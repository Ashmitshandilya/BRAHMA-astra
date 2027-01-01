/** The petals and their colours, drawn once for every logo in the window. */
export function LogoParts() {
  return (
    <svg width="0" height="0" aria-hidden style={{ position: 'absolute' }}>
      <defs>
        <linearGradient id="petal-in" x1="30" y1="51" x2="14" y2="13" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#FFEDEC" />
          <stop offset=".42" stopColor="#FDB6CB" />
          <stop offset="1" stopColor="#E4568F" />
        </linearGradient>
        <linearGradient id="petal-out" x1="30" y1="54" x2="2" y2="27" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#FCC0D0" />
          <stop offset=".48" stopColor="#F07AA8" />
          <stop offset="1" stopColor="#B8336F" />
        </linearGradient>
        <linearGradient id="seed" x1="32" y1="6" x2="32" y2="47" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#FFF8E4" />
          <stop offset=".52" stopColor="#FFD684" />
          <stop offset="1" stopColor="#F69B3C" />
        </linearGradient>
        <g id="two-petals">
          <path fill="url(#petal-out)" d="M1.8 25.6C6.4 29.2 9.6 31.6 10.7 35.2C13 44.4 19.8 50.9 29.8 53.6C14.6 57.2 1.6 47.4 1.8 25.6Z" />
          <path fill="url(#petal-in)" d="M14.2 12.2C18.4 17.4 23.9 23.4 23 32.4C22.5 39.6 25.5 45.8 30.5 50.8C19.6 48.6 12 40.6 11.5 29.8C11.3 23.4 12.3 17.2 14.2 12.2Z" />
        </g>
      </defs>
    </svg>
  );
}

/** Four petals for Brahma's four heads, around one golden seed. */
export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 64 64" aria-hidden>
      <use href="#two-petals" />
      <use href="#two-petals" transform="matrix(-1 0 0 1 64 0)" />
      <path
        className="seed"
        fill="url(#seed)"
        d="M32 5.5C34.4 15.4 39.2 22.6 39.2 32.2C39.2 38.8 36 43.7 32 47.3C28 43.7 24.8 38.8 24.8 32.2C24.8 22.6 29.6 15.4 32 5.5Z"
      />
    </svg>
  );
}
