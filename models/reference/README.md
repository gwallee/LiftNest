Put the riser you print today here as `riser.stl` (binary or ASCII STL, inches or millimetres).

The reference is assumed to be a 2.25" x 2.25" pocket with a 4" lift. If yours differs, pass
`--ref-pocket` and `--ref-lift` to the script.

Generate every size in the configurator:

    python3 tools/riser_variants.py models/reference/riser.stl --all

or one size:

    python3 tools/riser_variants.py models/reference/riser.stl --pocket 3.00 --lift 2

Output lands in models/generated/ as riser_<pocket>x<pocket>_<lift>in.stl.
