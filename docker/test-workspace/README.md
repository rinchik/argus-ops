# Synthetic test workspace fixture

Committed, inert fixture mounted read-only at `/host-workspace` by the
isolated `dev` service in `compose.test.yaml` only. It stands in for the
production host documentation mount so isolated development never reads
the real host workspace. Contains no private data.
