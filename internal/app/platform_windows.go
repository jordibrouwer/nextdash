//go:build windows

package app

// The Windows half of platform_unix.go.

import (
	"os"
	"syscall"

	"golang.org/x/sys/windows"
)

// statFilesystem reports the volume path sits on, counted in bytes. Windows has
// no inodes, and no reserve apart from quotas.
func statFilesystem(path string) (filesystemStat, error) {
	name, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return filesystemStat{}, err
	}
	var available, total, free uint64
	if err := windows.GetDiskFreeSpaceEx(name, &available, &total, &free); err != nil {
		return filesystemStat{}, err
	}
	return filesystemStat{BlockBytes: 1, Blocks: total, BlocksFree: free, BlocksAvail: available}, nil
}

// filesystemDevice: not asked on Windows, where each volume has its own path.
func filesystemDevice(string) (uint64, bool) {
	return 0, false
}

// writeAccess only sees the read-only attribute; a refusal by an access list
// shows on the write itself.
func writeAccess(path string) error {
	fi, err := os.Stat(path)
	if os.IsNotExist(err) {
		return syscall.ENOENT
	}
	if err != nil {
		return err
	}
	if !fi.IsDir() && fi.Mode().Perm()&0o200 == 0 {
		return os.ErrPermission
	}
	return nil
}

// fileOwner: Windows has no numeric owners.
func fileOwner(os.FileInfo) (uid, gid int, ok bool) {
	return 0, 0, false
}
