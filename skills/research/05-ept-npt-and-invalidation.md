---
name: EPT, NPT, invalidation and memory ownership
version: 1.0.0
checked: 2026-12-09
status: researched reference; target-specific runtime validation required
---

# EPT, NPT, invalidation and memory ownership

## Translation stages

A guest's own translation maps guest virtual addresses into guest physical addresses.
A virtualization translation stage maps guest physical addresses into backing physical storage.
A userspace VMM can also map its own allocations into guest physical space through an API.
These are different maps with different owners and fault-reporting rules.
A guest page fault is not automatically a virtualization translation violation.
An absent backing page is not automatically a guest operating-system bug.

[WHP guest mappings](https://learn.microsoft.com/en-us/virtualization/api/hypervisor-platform/funcs/whvmapgparange)
illustrate the distinction between host process memory and guest physical addresses.
Intel and AMD define their hardware translation mechanisms in their architecture manuals.

## Mapping record

Each mapping should carry:

- Guest physical start.
- Length with checked end-address arithmetic.
- Backing allocation identity.
- Backing allocation offset.
- Read, write and execute permissions.
- Cache/memory type selected by the backend.
- Page size and required alignment.
- Translation root or partition identity.
- Generation/version for stale-cache detection.
- Ownership and reference count.
- Invalidation action required by a change.
- Dirty tracking or access tracking policy.

## Before changing a mapping

- Identify every vCPU that can use the translation.
- Determine whether any emulator holds a pointer into the backing allocation.
- Determine whether a virtual device can DMA into it.
- Prevent new users from acquiring the old mapping.
- Publish the new state using the backend's synchronization rules.
- Perform the required translation invalidation.
- Wait until prior users cannot retain stale references.
- Reclaim storage only after that lifetime boundary.
- Log the generation transition for debugging.
- Include invalidation failures in the operation result.

## Large-page split plan

1. Confirm the original large mapping's boundaries and permissions.
2. Allocate the lower-level table with the required alignment.
3. Derive each child mapping from the original backing range.
4. Preserve relevant permissions and memory attributes.
5. Check every arithmetic step for overflow.
6. Publish the table only when all children are initialized.
7. Apply the backend-required synchronization and invalidation.
8. Re-run accesses at both sides of the split boundary.
9. Confirm neighboring mappings retain their original behavior.
10. Keep rollback storage alive until old users are gone.

## Useful discriminating experiments

- Read a mapped page and compare against the backing allocation.
- Write a mapped page and verify only that page changes.
- Execute a page with execute permission removed and inspect the exit type.
- Read a page with read permission removed where the backend permits that configuration.
- Access the final byte before a mapping boundary.
- Access the first byte beyond that boundary.
- Attempt a range whose end overflows the address width.
- Replace backing while a second vCPU repeatedly accesses the page.
- Unmap a page while a device emulation path holds a reference.
- Reuse an address-space identifier only after its required flush.
- Compare a normal guest fault against a missing second-stage mapping.
- Confirm fault records identify the correct namespace and access type.

## Cache-type review

- Do not treat page permissions as a cache-type selector.
- Do not map ordinary RAM and device MMIO through identical assumptions.
- Investigate whether overlapping mappings select incompatible cache attributes.
- Record the platform's memory-type capabilities.
- Distinguish architecture requirements from implementation conveniences.
- A benchmark that works on one CPU does not validate all memory-type combinations.
- Keep memory-type changes separate from guest code changes during diagnosis.

## Invalidation test evidence

- Old mapping generation.
- New mapping generation.
- vCPU identifiers active during the change.
- Guest address and access type used by the probe.
- Backend invalidation operation requested.
- Return/error status.
- Synchronization before old backing is freed.
- Number of iterations performed.
- Whether stale data or stale permissions were observed.
- CPU/backend configuration under which the result holds.

## Non-goals of an offset table

An offset table does not specify memory ordering.
An offset table does not validate backing allocation lifetime.
An offset table does not initialize reserved fields correctly.
An offset table does not make an unavailable feature available.
An offset table does not establish whether a host or guest owns a physical address.
An offset table does not replace the invalidation algorithm.
