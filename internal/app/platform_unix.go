//go:build !windows

package app

// What the operating system answers differently: filesystem figures, whether a
// write would be let through, and who owns a file. platform_windows.go is the
// other half; the release binaries are built for both.

import (
	"os"
	"syscall"
)

// statFilesystem asks the kernel about the filesystem path sits on.
func statFilesystem(path string) (filesystemStat, error) {
	var st syscall.Statfs_t
	if err := syscall.Statfs(path, &st); err != nil {
		return filesystemStat{}, err
	}
	block := statfsBlock(&st)
	return filesystemStat{
		BlockBytes:  block,
		Blocks:      uint64(st.Blocks),
		BlocksFree:  uint64(st.Bfree),
		BlocksAvail: uint64(st.Bavail),
		Inodes:      uint64(st.Files),
		InodesFree:  uint64(st.Ffree),
	}, nil
}

// filesystemDevice names the filesystem path sits on, for telling two paths on
// one disk from two disks.
func filesystemDevice(path string) (uint64, bool) {
	var st syscall.Stat_t
	if err := syscall.Stat(path, &st); err != nil {
		return 0, false
	}
	return uint64(st.Dev), true
}

// writeAccess is nil when the kernel would let a write to path through.
func writeAccess(path string) error {
	return syscall.Access(path, 2)
}

// fileOwner is the file's user and group, when the system has them.
func fileOwner(fi os.FileInfo) (uid, gid int, ok bool) {
	st, ok := fi.Sys().(*syscall.Stat_t)
	if !ok {
		return 0, 0, false
	}
	return int(st.Uid), int(st.Gid), true
}
