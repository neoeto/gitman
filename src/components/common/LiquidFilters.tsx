/**
 * Tiny procedural SVG filter definitions for progressive Liquid Glass rim refraction.
 * Zero bitmap assets, ~0.5 KB total.
 */
export function LiquidFilters() {
  return (
    <svg
      width="0"
      height="0"
      style={{ position: "absolute", "pointer-events": "none" }}
      aria-hidden="true"
    >
      <defs>
        <filter
          id="liquid-glass-refract"
          x="-8%"
          y="-8%"
          width="116%"
          height="116%"
          color-interpolation-filters="sRGB"
        >
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.012 0.018"
            numOctaves="2"
            seed="7"
            result="noise"
          />
          <feGaussianBlur in="noise" stdDeviation="1.4" result="smoothNoise" />
          <feDisplacementMap
            in="SourceGraphic"
            in2="smoothNoise"
            scale="5"
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
      </defs>
    </svg>
  );
}
