<!-- Owner: Sofia | Purpose: Report performance test findings. -->

| Test | Threads | Avg. Response | Execution Time | Throughput |
|---|---:|---:|---:|---:|
| CT-01 | 2 | 0.007083 s | 0.010581 s | 94.5117 ops/s |
| CT-02 | 2 | 0.008213 s | 0.049707 s | 40.2358 ops/s |
| CT-03 | 2 | 0.016898 s | 0.024827 s | 80.5575 ops/s |
| CT-04 | 1 | 0.003666 s | 0.003666 s | 0.0000 ops/s |
| CT-05 | 10 | 0.026317 s | 0.046322 s | 215.8797 ops/s |
| CT-06 | 2	| 0.006217 s | 0.052048 s | 19.2130 ops/s |

## Performance Analysis

- **CT-01 to CT-03:** Completed concurrent deduction and adjustment operations successfully within short execution times.
- **CT-04:** Throughput is 0 because the insufficient-stock request was intentionally rejected. This is an expected validation result, not a performance failure.
- **CT-05:** Achieved the highest throughput at 215.8797 operations per second while processing 10 concurrent threads.
- **CT-06:** Successfully handled a deadlock by rolling back the selected victim transaction while allowing the other transaction to commit.