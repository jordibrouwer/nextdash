//go:build linux

package app

import "syscall"

// statfsBlock is the size the block counts are in: the fragment size. Bsize is
// what the filesystem likes to be read in, and on a NAS mount (NFS) or a disk
// pool that is up to a megabyte, which made the disk many times its size.
func statfsBlock(st *syscall.Statfs_t) uint64 {
	if st.Frsize > 0 {
		return uint64(st.Frsize)
	}
	return uint64(st.Bsize)
}
