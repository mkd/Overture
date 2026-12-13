import type { CSSProperties } from 'react';
import type { PieceStyle } from '../../lib/types';

export type PieceCode =
  | 'wK'
  | 'wQ'
  | 'wR'
  | 'wB'
  | 'wN'
  | 'wP'
  | 'bK'
  | 'bQ'
  | 'bR'
  | 'bB'
  | 'bN'
  | 'bP';

interface PieceSvgProps {
  piece: PieceCode;
  pieceStyle?: PieceStyle;
  className?: string;
  style?: CSSProperties;
}

interface Palette {
  fill: string;
  stroke: string;
  detail: string;
  strokeWidth: number;
}

function getPalette(isWhite: boolean, style: PieceStyle): Palette {
  switch (style) {
    case 'neo':
      return isWhite
        ? { fill: '#FAF8F2', stroke: '#23262E', detail: '#5A5D66', strokeWidth: 1.35 }
        : { fill: '#272B34', stroke: '#111318', detail: '#A9AFBC', strokeWidth: 1.35 };
    case 'merida':
      return isWhite
        ? { fill: '#F3E7CC', stroke: '#2B2018', detail: '#4C382A', strokeWidth: 1.75 }
        : { fill: '#251D18', stroke: '#120D0A', detail: '#CFA968', strokeWidth: 1.65 };
    case 'mono':
      return isWhite
        ? { fill: '#F4F3EF', stroke: '#202329', detail: '#202329', strokeWidth: 1.45 }
        : { fill: '#1D2026', stroke: '#555C69', detail: '#C9A96E', strokeWidth: 1.3 };
    case 'classic':
    default:
      return isWhite
        ? { fill: '#F7F5EE', stroke: '#202227', detail: '#202227', strokeWidth: 1.65 }
        : { fill: '#1E2127', stroke: '#0E1014', detail: '#D9D6CD', strokeWidth: 1.65 };
  }
}

function MonoPiece({
  type,
  pal,
  className,
  style,
}: {
  type: string;
  pal: Palette;
  className?: string;
  style?: CSSProperties;
}) {
  const { fill, stroke, detail } = pal;

  switch (type) {
    case 'P':
      return (
        <svg viewBox="0 0 45 45" className={className} style={style} aria-hidden="true">
          <g fill={fill} stroke={stroke} strokeWidth="1.5" strokeLinejoin="round">
            <circle cx="22.5" cy="14" r="5" />
            <path d="M16 33l3.2-11.5h6.6L29 33z" />
            <rect x="12" y="33" width="21" height="5" rx="2.5" />
          </g>
        </svg>
      );
    case 'R':
      return (
        <svg viewBox="0 0 45 45" className={className} style={style} aria-hidden="true">
          <g fill={fill} stroke={stroke} strokeWidth="1.5" strokeLinejoin="round">
            <path d="M13 10h4v3h3.5v-3h4v3H28v-3h4v7l-2.5 2.5v13H15.5v-13L13 17z" />
            <rect x="11" y="32.5" width="23" height="5.5" rx="2" />
            <line x1="16" y1="18.5" x2="29" y2="18.5" stroke={detail} strokeWidth="1.3" />
          </g>
        </svg>
      );
    case 'N':
      return (
        <svg viewBox="0 0 45 45" className={className} style={style} aria-hidden="true">
          <g fill={fill} stroke={stroke} strokeWidth="1.5" strokeLinejoin="round">
            <path d="M16 33c.5-8 5-10 4-15-2.5 1-5 2.2-7.5 1.8-.8-2.2.8-5.5 3.5-8.5l2-3.5 3.5 2.2C28 10 34 16.5 33 33z" />
            <rect x="11" y="33" width="23" height="5" rx="2" />
            <circle cx="17.5" cy="14.5" r="1.1" fill={detail} stroke="none" />
          </g>
        </svg>
      );
    case 'B':
      return (
        <svg viewBox="0 0 45 45" className={className} style={style} aria-hidden="true">
          <g fill={fill} stroke={stroke} strokeWidth="1.5" strokeLinejoin="round">
            <circle cx="22.5" cy="8.5" r="2.2" />
            <path d="M22.5 11.5c-5.5 3.5-8 9.5-5.5 16l2.2 5.5h6.6l2.2-5.5c2.5-6.5 0-12.5-5.5-16z" />
            <line x1="19" y1="22.5" x2="26" y2="17.5" stroke={detail} strokeWidth="1.6" strokeLinecap="round" />
            <rect x="11" y="33" width="23" height="5" rx="2" />
          </g>
        </svg>
      );
    case 'Q':
      return (
        <svg viewBox="0 0 45 45" className={className} style={style} aria-hidden="true">
          <g fill={fill} stroke={stroke} strokeWidth="1.5" strokeLinejoin="round">
            <circle cx="10.5" cy="13" r="2" />
            <circle cx="22.5" cy="9.5" r="2.2" />
            <circle cx="34.5" cy="13" r="2" />
            <path d="M11 15.5l5.5 10 6-13.5 6 13.5 5.5-10-3 17.5H14z" />
            <rect x="11" y="33" width="23" height="5" rx="2" />
          </g>
        </svg>
      );
    case 'K':
    default:
      return (
        <svg viewBox="0 0 45 45" className={className} style={style} aria-hidden="true">
          <g fill={fill} stroke={stroke} strokeWidth="1.5" strokeLinejoin="round">
            <path d="M22.5 6.5v6M19.5 9.5h6" stroke={detail} strokeWidth="2" strokeLinecap="round" />
            <path d="M13 21.5c0-4.2 3.4-7 7-7 1.4 0 2 .6 2.5 1.3.5-.7 1.1-1.3 2.5-1.3 3.6 0 7 2.8 7 7 0 4.5-3.5 8-3.5 11.5h-12c0-3.5-3.5-7-3.5-11.5z" />
            <rect x="11" y="33" width="23" height="5" rx="2" />
          </g>
        </svg>
      );
  }
}

export function PieceSvg({ piece, pieceStyle = 'classic', className, style }: PieceSvgProps) {
  const isWhite = piece[0] === 'w';
  const pal = getPalette(isWhite, pieceStyle);
  const { fill, stroke, detail, strokeWidth } = pal;

  if (pieceStyle === 'mono') {
    return <MonoPiece type={piece[1] ?? 'P'} pal={pal} className={className} style={style} />;
  }

  const innerStrokeWidth = pieceStyle === 'neo' ? 1.05 : 1.25;

  switch (piece[1]) {
    case 'P':
      return (
        <svg viewBox="0 0 45 45" className={className} style={style} aria-hidden="true">
          <path
            d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z"
            fill={fill}
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {pieceStyle === 'merida' && (
            <path d="M14.5 36.5h16" stroke={detail} strokeWidth="1.3" strokeLinecap="round" />
          )}
        </svg>
      );

    case 'R':
      return (
        <svg viewBox="0 0 45 45" className={className} style={style} aria-hidden="true">
          <g
            fill={fill}
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M9 39h27v-3H9v3zM12 36v-4h21v4H12zM11 14V9h4v2h5V9h5v2h5V9h4v5" />
            <path d="M34 14l-3 3H14l-3-3" />
            <path d="M31 17v12.5H14V17" />
            <path d="M31 29.5l1.5 2.5h-20l1.5-2.5" />
            {pieceStyle !== 'neo' && (
              <path d="M14 16.5h17" stroke={detail} strokeWidth={innerStrokeWidth} fill="none" />
            )}
          </g>
        </svg>
      );

    case 'N':
      return (
        <svg viewBox="0 0 45 45" className={className} style={style} aria-hidden="true">
          <g
            fill={fill}
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21" />
            <path d="M24 18c.38 2.91-5.55 7.37-8 9-3 2-2.82 4.34-5 4-1.042-.94 1.41-3.04 0-3-1 0 .19 1.23-1 2-1 0-4.003 1-4-4 0-2 6-12 6-12s1.89-1.9 2-3.5c-.73-.994-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.78-1.992 2.5-3c1 0 1 3 1 3" />
            <circle cx="15" cy="15.5" r="0.95" fill={detail} stroke="none" />
            {pieceStyle !== 'neo' && (
              <path d="M10.5 25.5c-.3 1.2-.2 2.4.5 3" stroke={detail} fill="none" />
            )}
          </g>
        </svg>
      );

    case 'B':
      return (
        <svg viewBox="0 0 45 45" className={className} style={style} aria-hidden="true">
          <g
            fill={fill}
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M9 36c3.39-.97 10.11.43 13.5-2 3.39 2.43 10.11 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.39-.97-10.11.46-13.5-1-3.39 1.46-10.11.03-13.5 1-1.354.49-2.323.47-3-.5 1.354-1.94 3-2 3-2z" />
            <path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z" />
            <circle cx="22.5" cy="8" r="2.3" />
            <path
              d={
                pieceStyle === 'neo'
                  ? 'M20 18h5M22.5 15.5v5'
                  : 'M17.5 26h10M15 30h15m-7.5-14.5v5M20 18h5'
              }
              stroke={detail}
              strokeWidth={innerStrokeWidth}
              fill="none"
            />
          </g>
        </svg>
      );

    case 'Q':
      return (
        <svg viewBox="0 0 45 45" className={className} style={style} aria-hidden="true">
          <g
            fill={fill}
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="6" cy="12" r="2.2" />
            <circle cx="14" cy="9" r="2.2" />
            <circle cx="22.5" cy="8" r="2.2" />
            <circle cx="31" cy="9" r="2.2" />
            <circle cx="39" cy="12" r="2.2" />
            <path d="M9 26c8.5-1.5 21-1.5 27 0l2.5-12.5L31 25l-.3-14.1-5.2 13.6-3-14.5-3 14.5-5.2-13.6L14 25 6.5 13.5 9 26z" />
            <path d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z" />
            {pieceStyle !== 'neo' && (
              <path
                d="M11.5 30c3.5-1 18.5-1 22 0M12 33.5c6-1 15-1 21 0"
                stroke={detail}
                strokeWidth={innerStrokeWidth}
                fill="none"
              />
            )}
          </g>
        </svg>
      );

    case 'K':
    default:
      return (
        <svg viewBox="0 0 45 45" className={className} style={style} aria-hidden="true">
          <g
            fill={fill}
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M22.5 11.63V6M20 8h5" />
            <path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5" />
            <path d="M12.5 37c5.5 3.5 14.5 3.5 20 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-2.5-7.5-12-10.5-16-4-3 6 6 10.5 6 10.5v7z" />
            {pieceStyle !== 'neo' && (
              <path
                d="M12.5 30c5.5-3 14.5-3 20 0m-20 3.5c5.5-3 14.5-3 20 0m-20 3.5c5.5-3 14.5-3 20 0"
                stroke={detail}
                strokeWidth={innerStrokeWidth}
                fill="none"
              />
            )}
          </g>
        </svg>
      );
  }
}
