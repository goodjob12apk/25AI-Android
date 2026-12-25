# 25AI Engine 5 Modular System

## Central architecture
- AI Director
- Engine 5 Core
- Autonomous Worker Manager
- Task Scheduler
- Asset Instancing
- Render Optimization
- Parallel Rendering
- Render Merger
- Quality Control

## Worker rules
- Each worker has a stable worker_id.
- Each task has a unique job_id.
- Every claimed task must have a valid lease.
- Workers may only process compatible engine families.
- Expired leases may be retried safely.
- Active jobs must never be stolen.
- Idle workers must not shut down during rendering
  or result uploads.

## Storage
Google Drive is used for private project storage.
Never publish result files publicly by default.

## Compatibility
All modules communicate through versioned task contracts.
No module may modify another active job's workspace.
