package app

// filesystemStat is what statFilesystem answers, in blocks of BlockBytes.
// BlocksAvail leaves out root's reserve; BlocksFree includes it.
type filesystemStat struct {
	BlockBytes, Blocks, BlocksFree, BlocksAvail, Inodes, InodesFree uint64
}

/*
Free space, per filesystem the reader named.

Named rather than enumerated: a container sees dozens of overlay and tmpfs
mounts, and a tile listing them all is noise. On Unraid the ones that matter are
/mnt/user and /mnt/cache; on a NAS, /volume1.

statfs on an Unraid user share reports the pool total, which is the number
Unraid's own dashboard shows and the one the reader expects. Individual
/mnt/diskN paths report per disk. Both come through this same call -- noted
because summing the disks to "fix" the pool figure would be wrong.
*/

// DiskMount is one filesystem, as the reader named it.
//
// Used, free and reserved are kept apart rather than derived from each other:
// reserved blocks belong to root, so they are neither space in use nor space
// anybody can write to, and folding them into either one misreports the disk by
// whole gigabytes.
type DiskMount struct {
	Path          string  `json:"path"`
	Label         string  `json:"label,omitempty"`
	TotalBytes    uint64  `json:"totalBytes"`
	UsedBytes     uint64  `json:"usedBytes"`
	FreeBytes     uint64  `json:"freeBytes"`
	ReservedBytes uint64  `json:"reservedBytes"`
	UsedPercent   float64 `json:"usedPercent"`
	// Inodes run out independently of space -- a filesystem full of small
	// files can refuse a write with gigabytes showing free.
	InodesTotal uint64 `json:"inodesTotal,omitempty"`
	InodesFree  uint64 `json:"inodesFree,omitempty"`
	// Error is this mount's own failure. One unreadable disk does not blank
	// the tile: a spun-down or unmounted array disk is exactly the case where
	// the other figures still matter.
	Error string `json:"error,omitempty"`
}

// DiskMetrics carries the per-mount rows and the totals across them, so a tile
// can lead with one figure instead of making the reader add disks up.
type DiskMetrics struct {
	MetricStatus
	Mounts      []DiskMount `json:"mounts"`
	TotalBytes  uint64      `json:"totalBytes"`
	UsedBytes   uint64      `json:"usedBytes"`
	FreeBytes   uint64      `json:"freeBytes"`
	UsedPercent float64     `json:"usedPercent"`
	Readable    int         `json:"readable"`
	Unreadable  int         `json:"unreadable"`
}

// statfsBytes answers total and available bytes for a path, or nil when the
// filesystem cannot be read. Shared with the mount listing so both ask the
// kernel the same question in the same way.
func statfsBytes(path string) []uint64 {
	st, err := statFilesystem(path)
	if err != nil {
		return nil
	}
	return []uint64{st.BlockBytes * st.Blocks, st.BlockBytes * st.BlocksAvail}
}

func readDisks(paths []string, labels map[string]string) DiskMetrics {
	if len(paths) == 0 {
		return DiskMetrics{MetricStatus: MetricStatus{Reason: reasonNoMountsConfigured}}
	}

	out := DiskMetrics{
		MetricStatus: MetricStatus{Available: true},
		Mounts:       make([]DiskMount, 0, len(paths)),
	}
	counted := map[uint64]bool{}
	for _, path := range paths {
		mount := DiskMount{Path: path, Label: labels[path]}

		resolved, err := resolveHostPath(path)
		if err != nil {
			mount.Error = "refused"
			out.Mounts = append(out.Mounts, mount)
			out.Unreadable++
			continue
		}

		st, err := statFilesystem(resolved)
		if err != nil {
			mount.Error = "unreadable"
			out.Mounts = append(out.Mounts, mount)
			out.Unreadable++
			continue
		}

		block := st.BlockBytes
		mount.TotalBytes = block * st.Blocks
		// Bavail, not Bfree: the difference is reserved for root and is not
		// free to whoever is filling this disk up.
		mount.FreeBytes = block * st.BlocksAvail
		// Some FUSE and union filesystems report more free blocks than
		// blocks; unguarded, the subtraction wrapped to about 1.8e19.
		if st.Blocks >= st.BlocksFree {
			mount.UsedBytes = block * (st.Blocks - st.BlocksFree)
		}
		if st.BlocksFree >= st.BlocksAvail {
			mount.ReservedBytes = block * (st.BlocksFree - st.BlocksAvail)
		}
		mount.UsedPercent = diskUsedPercent(mount.UsedBytes, mount.FreeBytes)
		mount.InodesTotal = st.Inodes
		mount.InodesFree = st.InodesFree

		out.Mounts = append(out.Mounts, mount)
		out.Readable++
		// Two folders on one disk are that disk twice, not two disks.
		if device, ok := filesystemDevice(resolved); ok {
			if counted[device] {
				continue
			}
			counted[device] = true
		}
		out.TotalBytes += mount.TotalBytes
		out.UsedBytes += mount.UsedBytes
		out.FreeBytes += mount.FreeBytes
	}

	out.UsedPercent = diskUsedPercent(out.UsedBytes, out.FreeBytes)
	return out
}

// diskUsedPercent is how full a disk is the way df says it: over what can
// actually be written, without root's reserve. Over the whole size, a disk
// full for every writer read 95% and turned red only after it was.
func diskUsedPercent(used, free uint64) float64 {
	if used+free == 0 {
		return 0
	}
	return float64(used) / float64(used+free) * 100
}
