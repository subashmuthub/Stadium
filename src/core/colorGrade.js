import * as THREE from 'three';

/**
 * Installs a broadcast-style colour grade directly inside Three.js's
 * CustomToneMapping shader chunk (zero extra postprocessing pass, no CSS filters):
 *   - Neutral PBR highlight roll-off
 *   - Gentle contrast S-curve
 *   - ~1.30 saturation keeping whites and greys clean
 *   - Deep vivid grass greens & rich reds (prevents yellow-lime shift)
 */
export function installBroadcastToneMapping() {
  THREE.ShaderChunk.tonemapping_pars_fragment = /* glsl */ `
    #ifndef saturate
      #define saturate( a ) clamp( a, 0.0, 1.0 )
    #endif

    uniform float toneMappingExposure;

    // Neutral PBR curve + broadcast S-curve & colour grade
    vec3 CustomToneMapping( vec3 color ) {
      color *= toneMappingExposure;

      // 1. Neutral PBR compress curve (clean highlights, preserves hue)
      float peak = max( color.r, max( color.g, color.b ) );
      vec3 ratio = color / max( peak, 1e-5 );
      float compressed = peak / ( 1.0 + peak * 0.72 );
      float highlightDesat = smoothstep( 1.2, 4.5, peak ) * 0.35;
      vec3 neutral = mix( ratio * compressed, vec3( compressed ), highlightDesat );

      // 2. Contrast S-curve in display-ready space
      vec3 c = clamp( neutral, 0.0, 1.0 );
      c = mix( c, c * c * ( 3.0 - 2.0 * c ), 0.32 );

      // 3. Luminance-preserving saturation ~1.30 (whites & greys stay neutral)
      float lum = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
      vec3 sat = mix( vec3( lum ), c, 1.30 );

      // 4. Deep vivid grass greens (prevent yellow-lime shift)
      float greenMask = saturate( ( sat.g - max( sat.r, sat.b ) ) * 2.5 );
      sat.r = mix( sat.r, sat.r * 0.88, greenMask );
      sat.b = mix( sat.b, sat.b * 1.05, greenMask );

      return clamp( sat, 0.0, 1.0 );
    }
  `;
}
