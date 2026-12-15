//go:build linux || darwin || dragonfly || freebsd || netbsd || openbsd

package main

import "golang.org/x/sys/unix"

// maskEcho turns off echo on the terminal fd names, keeping line editing and
// Ctrl-C as term.ReadPassword does, and returns what puts the terminal back as
// it was. It is done here rather than by term.ReadPassword because that turns
// echo off on the goroutine that reads, where it could land after an
// interrupted prompt had already put the terminal back.
func maskEcho(fd int) (restore func() error, err error) {
	saved, err := unix.IoctlGetTermios(fd, ioctlReadTermios)
	if err != nil {
		return nil, err
	}
	masked := *saved
	masked.Lflag &^= unix.ECHO
	masked.Lflag |= unix.ICANON | unix.ISIG
	masked.Iflag |= unix.ICRNL
	if err := unix.IoctlSetTermios(fd, ioctlWriteTermios, &masked); err != nil {
		return nil, err
	}
	return func() error { return unix.IoctlSetTermios(fd, ioctlWriteTermios, saved) }, nil
}
