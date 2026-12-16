// Original landscape used on the welcome screen and the search overview.
export function Landscape() {
  return <svg aria-hidden="true" className="landscape" viewBox="0 0 760 490" preserveAspectRatio="xMaxYMax slice">
    <defs>
      <linearGradient id="sky" x2="0" y2="1">
        <stop stopColor="#382f91"/><stop offset=".45" stopColor="#7863ec"/>
        <stop offset=".7" stopColor="#c799ec"/><stop offset=".86" stopColor="#ffc498"/>
      </linearGradient>
      <radialGradient id="glow"><stop stopColor="#ffdeab"/><stop offset="1" stopColor="#ff917c" stopOpacity="0"/></radialGradient>
      <linearGradient id="sun" x2="0" y2="1"><stop stopColor="#fffce0"/><stop offset="1" stopColor="#ffc894"/></linearGradient>
      <linearGradient id="wing" x2=".8" y2="1"><stop stopColor="white"/><stop offset="1" stopColor="#c7d4ff"/></linearGradient>
      <linearGradient id="hill" x2="0" y2=".9"><stop stopColor="#524aae"/><stop offset="1" stopColor="#282671"/></linearGradient>
      <path id="pine" d="M0 0 -3 13 -1 12 -6 22 -3 21 -9 32 -5 31 -12 43 -2 41 -2 47 2 47 2 41 12 43 5 31 9 32 3 21 6 22 1 12 3 13Z"/>
      <path id="star" d="M0-6Q.6-.6 5 0Q.6.6 0 6Q-.6.6-5 0Q-.6-.6 0-6"/>
    </defs>
    <path d="M0 0h760v490H0z" fill="url(#sky)"/>
    <circle cx="501" cy="369" r="220" fill="url(#glow)"/>
    <circle cx="501" cy="369" r="61" fill="url(#sun)"/>
    <g fill="#fff" opacity=".8">
      {Array.from({ length: 68 }, (_, i) => <circle key={i} cx={(i*71)%754} cy={(i*i*31)%294} r={i%3*.45+.45}/>)}
      <use href="#star" x="414" y="185"/><use href="#star" x="689" y="122"/><use href="#star" x="608" y="259"/>
      <use href="#star" x="203" y="293"/><use href="#star" x="315" y="206"/>
    </g>
    <g fill="#fff5ed" opacity=".36">
      <path d="M690 268h-67q4-6 14-6 8-16 20-6 8-26 27-25 16 0 22 17 20-11 30 7 11 0 16 6h-62zM603 275h99l-22 3h-83Z"/>
      <path d="M183 334q11-10 26-9 13-27 34-18 25-35 47 0 20-8 29 8 21-1 35 13h-64l-12 6ZM306 339h81l-17 3h-72Z"/>
    </g>
    <path d="M0 356 88 313l75 52 68-15 58 16 60-10 65 37 31-10 20 6 56-23 23 3 70-32 89 34 57-23v142H0Z" fill="#9180d3"/>
    <path d="M0 381 106 318l83 70 60-16 71-56 38 25 19 1 95 59 64-15 81-66 15 2 71-62 57 43v187H0Z" fill="#655cbd"/>
    <path d="m703 260-41 64 28-15-40 48 64-37 46 21v-38ZM320 316l-21 45 14-4-19 34 47-49 14 9-5-15Z" fill="#a198ee"/>
    <path d="M0 350q125 15 220 49t214 21q125-4 213-44l113-46v160H0Z" fill="url(#hill)"/>
    <path d="M0 342q108 62 258 91 250 42 502-64v121H0Z" fill="#24225e"/>
    <g fill="#24225e">{Array.from({ length: 52 }, (_, i) => {
      const x = i * 15;
      const scale = (0.25 + i%7*.06) * (1+Math.abs(x-390)/300);
      const y = 451 - (x-410)**2/1550;
      return <use key={i} href="#pine" transform={'translate('+x+' '+(y-scale*40)+') scale('+scale+')'} />;
    })}</g>
    <path d="M0 395q152 4 315 62t445-56v89H0Z" fill="#191942"/>
    <g fill="#191942">{[8,42,71,99,126,644,673,694,732,757].map((x,i) =>
      <use key={x} href="#pine" transform={'translate('+x+' '+(442-(1+i%3*.48)*46)+') scale('+(1+i%3*.48)+')'} />)}</g>
    <path d="M40 405C210 440 449 315 391 261c-36-35-92 59 30 42 62-8 97-51 139-95" stroke="white" opacity=".85" strokeWidth="2" strokeDasharray="5 8" strokeLinecap="round" fill="none"/>
    <g transform="translate(504 133) rotate(-8 80 46)">
      <path d="M0 43 162 0 94 105 65 66 44 89 41 61Z" fill="url(#wing)"/>
      <path d="m41 61 121-61L65 66 44 89Z" fill="#a7adf7"/>
      <path d="m44 89 21-23 9 12Z" fill="#7478da"/>
      <path d="M0 43 162 0 41 61Z" fill="#fff"/>
    </g>
  </svg>;
}
