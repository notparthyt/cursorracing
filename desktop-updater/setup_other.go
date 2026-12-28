//go:build !windows

package main

import "errors"

func showError(string) {}
func setup(config, initial, legacy, seed string, offline bool) (string, error) {
	return "", errors.New("Graphical setup requires Windows")
}

func launchWithProgress(config, root, seed string, offline bool) (string, error) {
	return prepare(root, seed, offline)
}
