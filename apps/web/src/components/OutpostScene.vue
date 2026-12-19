<template>
  <svg viewBox="0 0 800 600" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="dusk" x2="0" y2="1">
        <stop stop-color="#181e23"/><stop offset=".32" stop-color="#454244"/>
        <stop offset=".63" stop-color="#c67347"/><stop offset=".78" stop-color="#ffc268"/>
      </linearGradient>
      <path id="fir" d="M0 0l-9 26 5-2-11 20 8-2-14 23 11-4-18 26 25-6v18h6V81l24 7-17-26 10 3L7 42l8 2L4 24l5 2z"/>
      <pattern id="grain" width="150" height="150" patternUnits="userSpaceOnUse">
        <filter id="speckle"><feTurbulence baseFrequency=".77" numOctaves="2" stitchTiles="stitch"/></filter>
        <rect width="150" height="150" filter="url(#speckle)" opacity=".14"/>
      </pattern>
    </defs>
    <path fill="url(#dusk)" d="M0 0h800v600H0z"/>
    <circle cx="290" cy="338" r="96" fill="#ffe197"/>
    <path fill="#885746" opacity=".52" d="m0 261 164 14 95-2 72 7-203 2L0 275zm800-33-175 11-63 9-129 5 367 1zm-800 92 88 12 184 8-156 1L0 346zm800 6-250 16-100 4-129 12 479-8z"/>
    <path fill="#86513e" d="m0 362 84-21 61 24 58-9 59 22 51-7 96 20 36-21 52 2 115-45 48 6 45-19 95 33v170H0z"/>
    <path fill="#583e38" d="m0 367 100-10 70 46 78-5 96 23 143-26 44-19 105 12 42-23 122 14v150H0z"/>
    <path fill="#342f31" d="m0 425 152 15 89-12 130 21 109-32 62-7 98 6 160-61v212H0z"/>
    <g fill="#27262a">
      <use v-for="i in 56" :key="i" href="#fir" :transform="`translate(${i*15-18} ${424+Math.sin(i/4)*16-(i*17%25)}) scale(${.32+i*7%9/20})`"/>
    </g>
    <path fill="#1a1e22" d="m0 431 105-9 154 46 55 14 192-51 88-9 134 2 72-19v195H0z"/>
    <g stroke="#191c20" fill="none">
      <path stroke-width="8" d="m525 455 26-166h62l28 160m-90-160 54 147"/>
      <path stroke-width="4" d="m548 293 80 72-94 69m82-140-76 72 95 61m-98-64h90m-90 7h90"/>
      <path stroke-width="3" d="M517 288v-20h132v20m-122 0v-20m112 20v-20M607 230v-71m-13 35h24m-23-13h23m-38 53v-35"/>
      <path fill="#191c20" d="M509 286h148v7H509zm26 0v-40h-14l60-22 63 22h-15v40z"/>
      <path stroke="#ffc26c" stroke-width="14" stroke-dasharray="17 4" d="M544 260h76"/>
      <path stroke-width="2" d="M-10 320Q110 400 181 365q97 88 179 63m-370-99q118 76 191 42 100 92 179 62"/>
      <path stroke-width="6" d="m176 469 6-117m-18 12 36 2m159 121 1-68m-9 8h20"/>
      <path stroke-width="2.5" d="m392 197 10 6 11-10m29 26 7 5 9-7m-90 11 5 4 7-6"/>
    </g>
    <g fill="#101519">
      <use href="#fir" transform="translate(38 220) scale(3.3)"/>
      <use href="#fir" transform="translate(116 331) scale(2.1)"/>
      <use href="#fir" transform="translate(771 193) scale(3.6)"/>
      <use href="#fir" transform="translate(698 340) scale(2)"/>
      <path d="m0 450 160 35 126 39 210-46 92 5 99-27 113-5v149H0z"/>
    </g>
    <path fill="#6f5543" d="m366 471 55-9-38 12 21 6-65 26-74 25 80-11 70 6-72 12-61 12-88 50H48l226-73 97-33-29-7 37-8z"/>
    <rect width="800" height="600" fill="url(#grain)"/>
  </svg>
</template>
