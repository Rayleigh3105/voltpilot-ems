#!/bin/sh
# Eine ganze Hochlastzeit ohne Cloud mit dem echten ARMv7-Programm von Edge
# Industrie unter qemu-arm: derselbe Ablauf wie auf Edge Light.
#
#   edge-industrie/test/hochlast-probe.sh
VP_PROBE_BOX=industrie exec "$(dirname "$0")/../../edge-light/test/hochlast-probe.sh"
