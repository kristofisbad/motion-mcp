# Cameras, lights and 3D layers

Read this when a layer is or becomes 3D, or the plan uses a camera or a light.

## 3D layers

- Turn a layer 3D with `setLayerSwitches {"switches": {"threeD": true}}`; later
  operations of the same plan can already use Z. Every layer operation works on
  3D layers. Their `position`, `anchorPoint` and `scale` are `[x, y, z]` (a
  two-value write is refused, so Z is never lost; read the current values
  first) and they add `rotationX`, `rotationY` (degrees, `rotation` is Z) and
  `orientation` `[x, y, z]`. Turning `threeD` off drops Z and those rotations
  for good.
- Card flip: switch `threeD` on, then key `rotationY` 0 to 180 with
  `setKeyframes`. Animate turns with `rotationX`/`rotationY`: `orientation`
  takes the shortest way and wraps at 360.
- Moving a layer in Z changes its screen position and size. To keep the
  layout, scale its XY offset from the camera axis by (distance + z) / distance.

## Cameras and lights

- Cameras and lights: `createCamera` (`ref`, optional `name`, `position`,
  `pointOfInterest`, `zoom`, `oneNode`) and `createLight` (`ref`, optional
  `name`, `type` — "parallel"|"spot"|"point"|"ambient" — `position`,
  `pointOfInterest`, `intensity`, `color`) add them; later operations of the
  same plan can target the ref.
  Defaults keep the Z=0 plane looking unchanged: camera zoom = width × 50 / 36
  with position `[w/2, h/2, -zoom]` and point of interest `[w/2, h/2, 0]`; light
  position `[w/2, h/2, -w×25/36]`, point of interest `[w/2, h/2, 0]`, intensity
  100, color #FFFFFF. A one-node camera (`oneNode: true`) has no point of
  interest; ambient lights have no position or point of interest, point lights
  no point of interest. Existing cameras and lights can be moved, rotated,
  renamed, retimed, reordered, parented and duplicated; their `anchorPoint` is
  the point of interest.
- Lens, light and material options are ordinary properties, so `setProperty`,
  `setKeyframes`, `removeKeyframes`, `setKeyEase`, `setExpression`, `offsetKeys`
  and `scaleKeyTiming` take them: camera `zoom`, `depthOfField`,
  `focusDistance`, `aperture`, `blurLevel`, `irisShape`, `irisRotation`,
  `irisRoundness`, `irisAspectRatio`, `irisDiffractionFringe`, `highlightGain`,
  `highlightThreshold`, `highlightSaturation`; light `lightIntensity`,
  `lightColor` ("#RRGGBB"), `coneAngle`, `coneFeather`, `lightFalloff` (1 none,
  2 smooth, 3 inverse square), `falloffRadius`, `falloffDistance`,
  `lightCastsShadows`, `shadowDarkness`, `shadowDiffusion`; material options on
  3D layers `castsShadows`, `acceptsShadows`, `acceptsLights`,
  `lightTransmission`, `ambient`, `diffuse`, `specularIntensity`,
  `specularShininess`, `metal`. `depthOfField`, `irisShape` and `lightFalloff`
  keep hold keys only (omit the ease); `lightCastsShadows`, `castsShadows`,
  `acceptsShadows` and `acceptsLights` are static (no keys, no expression).
  What AE hides refuses: cone options are spot-only, falloff and shadow options
  are not on ambient lights, `falloffRadius`/`falloffDistance` need
  `lightFalloff` above 1 first (in this plan or an earlier one), and material
  options need a 3D layer (`setLayerSwitches` earlier in the same plan counts).
- Lights only affect 3D layers, and adding any light turns off AE's default
  lighting, so 3D layers go dark without a light on them — usually add an
  ambient fill light. Shadows need `lightCastsShadows: 1` on the light,
  `castsShadows: 1` on the caster and `acceptsShadows: 1` on the receiver.
  Depth of field needs `depthOfField: 1` with `focusDistance` and `aperture`.
