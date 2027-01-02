#!/usr/bin/env python3
"""Out-of-band PTY bridge for the Argus container terminal.

Replaces the former `script -qec` spawn, whose only control channel
was the shell's own stdin: resizing wrote `stty ...` keystrokes into
the same stream as user input, so a half-typed line or a foreground
stdin reader (cat, vim, ...) received and executed them.

Channel contract (spawned by worker/src/terminal.ts):
  fd 0  stdin   -> PTY master (user keystrokes only)
  fd 1  stdout  <- PTY master (terminal output only)
  fd 3  control -> one line per request: `RESIZE <cols> <rows>`

Resize sets the window size with the TIOCSWINSZ ioctl on the PTY
master and signals the foreground process group with SIGWINCH.
No byte is ever written to the PTY from the control channel.

The shell runs as a session leader with the slave as its controlling
terminal, so job control, echo and line editing are genuine PTY
semantics. The helper exits when the shell exits or when stdin /
control reach EOF; the parent kills it on close, which closes the
master and delivers SIGHUP to the shell. The helper propagates the
child's real exit status (exit code, or 128+signal) as its own, so
the terminal layer reports what the shell actually did.
"""

import fcntl
import os
import select
import signal
import struct
import sys
import termios

TIOCSWINSZ = termios.TIOCSWINSZ


def set_winsize(fd: int, cols: int, rows: int) -> None:
    fcntl.ioctl(fd, TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))


def write_all(fd: int, data: bytes) -> None:
    """Write every byte; os.write may return short counts."""
    view = memoryview(data)
    while view:
        written = os.write(fd, view)
        view = view[written:]


def decode_status(status: int) -> int:
    if os.WIFEXITED(status):
        return os.WEXITSTATUS(status)
    if os.WIFSIGNALED(status):
        return 128 + os.WTERMSIG(status)
    return 1


class _Terminate(Exception):
    """Raised by the SIGTERM/SIGINT handler to stop the loop and reap."""


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: terminal-pty.py <shell>", file=sys.stderr)
        return 2
    shell = sys.argv[1]
    master, slave = os.openpty()
    # Initial size before exec: the shell and `stty size` see the
    # default immediately; later resizes arrive on fd 3.
    set_winsize(slave, 80, 24)
    pid = os.fork()
    if pid == 0:
        # Child: session leader, slave as controlling terminal.
        try:
            os.close(master)
            os.setsid()
            fcntl.ioctl(slave, termios.TIOCSCTTY, 0)
            os.dup2(slave, 0)
            os.dup2(slave, 1)
            os.dup2(slave, 2)
            if slave > 2:
                os.close(slave)
            os.environ["TERM"] = "xterm-256color"
            os.execv(shell, [shell, "-i"])
        except OSError:
            os._exit(127)
    # Parent: forward stdin -> master, master -> stdout, control on fd 3.
    os.close(slave)
    control = os.fdopen(3, "rb", buffering=0)

    reaped: int | None = None

    def poll_child() -> int | None:
        nonlocal reaped
        if reaped is not None:
            return reaped
        try:
            done, status = os.waitpid(pid, os.WNOHANG)
        except ChildProcessError:
            reaped = 0
            return reaped
        if done:
            reaped = decode_status(status)
        return reaped

    def reap_blocking() -> int:
        nonlocal reaped
        if reaped is not None:
            return reaped
        try:
            _done, status = os.waitpid(pid, 0)
        except ChildProcessError:
            reaped = 0
        else:
            reaped = decode_status(status)
        return reaped

    def terminate(signum: int, _frame: object) -> None:
        try:
            os.killpg(pid, signal.SIGTERM)
        except OSError:
            pass
        try:
            os.close(master)
        except OSError:
            pass
        raise _Terminate()

    signal.signal(signal.SIGTERM, terminate)
    signal.signal(signal.SIGINT, terminate)

    def apply_resize(cols: int, rows: int) -> None:
        try:
            set_winsize(master, cols, rows)
        except OSError:
            return
        try:
            fg = os.tcgetpgrp(master)
        except OSError:
            fg = pid
        try:
            os.killpg(fg, signal.SIGWINCH)
        except OSError:
            pass

    def handle_control_line(line: bytes) -> None:
        parts = line.split()
        if len(parts) == 3 and parts[0] == b"RESIZE":
            try:
                apply_resize(int(parts[1]), int(parts[2]))
            except ValueError:
                pass

    fds = [0, master, control.fileno()]
    control_buffer = b""
    try:
        while True:
            try:
                ready, _, _ = select.select(fds, [], [], 1.0)
            except InterruptedError:
                continue
            if not ready:
                # Reap check: exit once the shell has exited.
                if poll_child() is not None:
                    break
                continue
            for fd in ready:
                if fd == 0:
                    data = os.read(0, 65536)
                    if not data:
                        # Stdin EOF: closing the master delivers
                        # SIGHUP; reap below reports the status.
                        os.close(master)
                        return reap_blocking()
                    write_all(master, data)
                elif fd == master:
                    try:
                        data = os.read(master, 65536)
                    except OSError:
                        return reap_blocking()
                    if not data:
                        return reap_blocking()
                    write_all(1, data)
                else:
                    data = os.read(fd, 4096)
                    if not data:
                        # Control EOF only removes that channel;
                        # the session lives on stdin/master.
                        fds.remove(fd)
                        continue
                    control_buffer += data
                    while b"\n" in control_buffer:
                        line, control_buffer = control_buffer.split(b"\n", 1)
                        handle_control_line(line)
            if poll_child() is not None:
                break
    except _Terminate:
        return reap_blocking()
    except OSError:
        return reap_blocking()
    return reap_blocking()


if __name__ == "__main__":
    sys.exit(main())
