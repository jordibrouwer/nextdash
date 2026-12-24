//go:build !windows && !linux

package app

import "syscall"

// statfsBlock is the size the block counts are in, which outside Linux is Bsize.
func statfsBlock(st *syscall.Statfs_t) uint64 {
	return uint64(st.Bsize)
}
