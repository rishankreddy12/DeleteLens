import { Layers } from "lucide-react";

// Small inline SVG so the sign-in screen needs no image service or animation library.
export default function AccountArt() {
  const nodes = [
    [92, 207],
    [588, 207],
    [169, 414],
    [511, 414],
  ];
  return (
    <div className="accountArt" aria-hidden="true">
      <svg viewBox="0 0 680 520" fill="none">
        <defs>
          <pattern
            id="mesh"
            width="96"
            height="48"
            patternUnits="userSpaceOnUse"
          >
            <path d="M0 0 96 48M0 48 96 0" stroke="#fff" strokeOpacity=".065" />
            <circle cx="48" cy="24" r="1.5" fill="#eee" opacity=".3" />
          </pattern>
          <radialGradient id="falloff">
            <stop offset=".52" stopColor="#fff" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </radialGradient>
          <mask id="meshFade">
            <ellipse cx="340" cy="300" rx="410" ry="240" fill="url(#falloff)" />
          </mask>
          <linearGradient id="steel">
            {[
              "#777",
              "#212121",
              "#555",
              "#252525",
              "#111",
              "#080808",
              "#141414",
              "#505050",
              "#aaa",
            ].map((color, i) => (
              <stop
                key={i}
                offset={[0, 0.025, 0.14, 0.29, 0.46, 0.73, 0.9, 0.985, 1][i]}
                stopColor={color}
              />
            ))}
          </linearGradient>
          <linearGradient id="lid" x2=".8" y2="1">
            <stop stopColor="#888" />
            <stop offset=".28" stopColor="#393939" />
            <stop offset=".64" stopColor="#222" />
            <stop offset="1" stopColor="#0c0c0c" />
          </linearGradient>
          <linearGradient id="chrome">
            <stop stopColor="#888" />
            <stop offset=".19" stopColor="#fff" />
            <stop offset=".5" stopColor="#575757" />
            <stop offset=".88" stopColor="#ddd" />
            <stop offset="1" stopColor="#777" />
          </linearGradient>
          <g id="disk">
            <ellipse cy="52" rx="112" ry="46" fill="#090909" stroke="#555" />
            <path
              d="M-113 47a113 46 0 0 0 226 0"
              stroke="#ff4343"
              strokeWidth="3"
              className="diskLight"
            />
            <path
              d="M-118 0v42a118 48 0 0 0 236 0V0"
              fill="url(#steel)"
              stroke="#777"
            />
            <ellipse
              rx="118"
              ry="48"
              fill="url(#lid)"
              stroke="url(#chrome)"
              strokeWidth="1.7"
            />
            <ellipse rx="109" ry="43" stroke="#fff" opacity=".14" />
            <path
              d="M-117 39a117 47 0 0 0 234 0"
              stroke="url(#chrome)"
              opacity=".32"
            />
            <circle
              cx="68"
              cy="57"
              r="3.2"
              fill="#ff5252"
              className="diskLight"
            />
            <circle cx="80" cy="53" r="2.5" fill="#bbb" />
          </g>
          <g id="tableIcon">
            <path
              d="M-53 0V12Q-53 16 -45 20L-9 38Q0 43 9 38L45 20Q53 16 53 12V0"
              fill="url(#steel)"
              stroke="#666"
            />
            <path
              d="M-45 -7L-9 -25Q0 -30 9 -25L45 -7Q61 0 45 7L9 25Q0 30 -9 25L-45 7Q-61 0 -45 -7Z"
              fill="url(#lid)"
              stroke="url(#chrome)"
              strokeWidth="1.5"
            />
            <g
              transform="matrix(1 .5 -1 .5 0 0)"
              stroke="#eee"
              strokeWidth="2.3"
            >
              <rect x="-18" y="-15" width="36" height="30" rx="4" />
              <path d="M-18 -5H18M-18 5H18M-6 -5V15M6 -5V15" />
            </g>
          </g>
          <path
            id="wires"
            d="M340 302 253 345Q241 351 229 345L187 324Q175 318 163 324L99 356Q87 362 99 368L169 403 M340 302 427 345Q439 351 451 345L493 324Q505 318 517 324L581 356Q593 362 581 368L511 403 M340 302 257 261Q245 255 233 261L205 275Q193 281 181 275L92 230 M340 302 423 261Q435 255 447 261L475 275Q487 281 499 275L588 230"
          />
        </defs>
        <rect
          width="680"
          height="520"
          fill="url(#mesh)"
          mask="url(#meshFade)"
        />
        <ellipse cx="340" cy="321" rx="180" ry="68" fill="#000" opacity=".65" />
        <use
          href="#wires"
          stroke="#ff5151"
          strokeOpacity=".6"
          strokeWidth="2"
        />
        <use
          href="#wires"
          className="wireFlow"
          stroke="#ff9999"
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray="26 340"
        />
        {nodes.map(([x, y], i) => (
          <g key={x} transform={`translate(${x} ${y})`}>
            <use
              href="#tableIcon"
              className="orbitTable"
              style={{ animationDelay: (i % 2) * -1.6 + "s" }}
            />
          </g>
        ))}
        <g transform="translate(340 117)">
          <use href="#disk" y="121" />
          <use href="#disk" y="60" className="diskMiddle" />
          <g className="diskTop">
            <use href="#disk" />
            <g transform="translate(-42 -22) scale(3.5 1.85)" color="#fff">
              <Layers width="24" height="24" strokeWidth={1.65} />
            </g>
          </g>
        </g>
      </svg>
    </div>
  );
}
