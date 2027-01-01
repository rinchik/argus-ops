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
master and delivers SIGHUP to the shell.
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

    def terminate(signum, _frame):
        try:
            os.killpg(pid, signal.SIGTERM)
        except OSError:
            pass
        try:
            os.close(master)
        except OSError:
            pass
        raise SystemExit(0)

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
                done, _status = os.waitpid(pid, os.WNOHANG)
                if done:
                    return 0
                continue
            for fd in ready:
                if fd == 0:
                    data = os.read(0, 65536)
                    if not data:
                        os.close(master)
                        return 0
                    os.write(master, data)
                elif fd == master:
                    try:
                        data = os.read(master, 65536)
                    except OSError:
                        return 0
                    if not data:
                        return 0
                    os.write(1, data)
                else:
                    data = os.read(fd, 4096)
                    if not data:
                        fds.remove(fd)
                        continue
                    control_buffer += data
                    while b"\n" in control_buffer:
                        line, control_buffer = control_buffer.split(b"\n", 1)
                        handle_control_line(line)
            done, _status = os.waitpid(pid, os.WNOHANG)
            if done:
                return 0
    except SystemExit:
        return 0
    except OSError:
        return 0


if __name__ == "__main__":
    sys.exit(main())
