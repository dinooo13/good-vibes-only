#!/bin/sh
# Fixture setup for verify-starter: configure a local git identity so the
# candidate can commit cleanly inside Sevro's isolated HOME.
set -eu

git config user.name "Eval User"
git config user.email "eval@example.com"
