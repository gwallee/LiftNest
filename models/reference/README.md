The riser you print today, exported from Bambu Studio: riser.3mf (2.25" x 2.25" pocket, 4" lift, 0.30" deep pocket, 3.60" foot).

Generate every size in the configurator:

    npm run models

or one size:

    python3 tools/riser_variants.py models/reference/riser.3mf --pocket 3.00 --lift 2

Output lands in models/generated/ as riser_<pocket>x<pocket>_<lift>in.stl (not committed; regenerate any time).
