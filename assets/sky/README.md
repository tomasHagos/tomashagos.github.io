# Sky lighting

`sky_rgbe.png`: Poly Haven HDRI "kloofendal_48d_partly_cloudy" (CC0), 512x256, stored as RGBE
(RGB mantissa, alpha = exponent + 128). The sun is clamped (the scene has its own sun light), the
ground below the horizon is replaced with a grey-green town tone, and the horizon gets a hazy band.
Decoded in `detail3d.js` (lighting): fill light (spherical harmonics) + reflections on shiny materials.
