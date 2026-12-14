// Decorative vector layers share the app's palette and never request external assets.
export default function DataLayers() {
  return (
    <svg
      className="dataLayers"
      aria-hidden="true"
      viewBox="0 0 520 240"
      fill="none"
    >
      <defs>
        <linearGradient id="surface" x1="0" y1="0" x2=".82" y2="1">
          <stop stopColor="#edffff" stopOpacity=".88" />
          <stop offset=".32" stopColor="#55ffe2" stopOpacity=".68" />
          <stop offset=".68" stopColor="#0ddfc9" stopOpacity=".34" />
          <stop offset="1" stopColor="#63efff" stopOpacity=".87" />
        </linearGradient>
        <linearGradient id="bevel">
          {[
            "#c8ffff",
            "#079b9d",
            "#06749b",
            "#88fff5",
            "#0cdfc3",
            "#078dae",
            "#cbffff",
          ].map((v, i) => (
            <stop
              key={v}
              offset={[0, 0.04, 0.45, 0.5, 0.55, 0.95, 1][i]}
              stopColor={v}
            />
          ))}
        </linearGradient>
        <g id="plate" strokeLinejoin="round">
          <path
            d="M-106 0v10q0 5 10 10l84 42q12 6 24 0l84-42q10-5 10-10V0L0 53Z"
            fill="url(#bevel)"
            stroke="#99ffff"
            strokeOpacity=".74"
          />
          <path
            d="M-96 -9L-12 -51Q0 -57 12 -51L96 -9Q116 0 96 9L12 51Q0 57 -12 51L-96 9Q-116 0 -96 -9Z"
            fill="url(#surface)"
            stroke="#ccfffa"
            strokeWidth="1.6"
          />
          <path d="M-91 5L-10 45Q0 50 10 45L91 5" stroke="#fff" opacity=".45" />
        </g>
        <g id="traces">
          <path d="M236 130L126 75H63M216 157L130 114H22M266 174L163 225H59M196 149L116 189H74M245 85L148 36H104" />
          {[
            [63, 75],
            [22, 114],
            [59, 225],
            [74, 189],
            [104, 36],
          ].map(([cx, cy]) => (
            <circle key={cx} cx={cx} cy={cy} r="3.5" fill="#72ffec" />
          ))}
        </g>
      </defs>
      <g stroke="#56eee1" strokeOpacity=".47">
        <use href="#traces" />
        <use href="#traces" transform="translate(530 240) rotate(180)" />
      </g>
      <g
        className="signal"
        stroke="#d3fffa"
        strokeWidth="2"
        strokeDasharray="12 220"
      >
        <use href="#traces" />
        <use href="#traces" transform="translate(530 240) rotate(180)" />
      </g>
      <g transform="translate(265 119)">
        <use href="#plate" y="39" opacity=".72" />
        <use href="#plate" y="0" opacity=".92" />
        <g className="floatingPlate">
          <use href="#plate" y="-39" />
          <g
            transform="matrix(1 .5 -1 .5 0 -39)"
            stroke="#ecffff"
            strokeWidth="2.5"
          >
            <rect
              x="-31"
              y="-24"
              width="62"
              height="48"
              rx="6"
              fill="#0e555f"
              fillOpacity=".26"
            />
            <path d="M-31 -7h62M-31 8h62M-10 -7v31M11 -7v31" />
            <path d="M-23 -15h14" strokeLinecap="round" />
          </g>
        </g>
      </g>
    </svg>
  );
}
