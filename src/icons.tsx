// 깔끔한 선 아이콘 (Lucide 스타일, 직접 그린 SVG). 색은 currentColor를 따른다.
const P: Record<string, string> = {
  folder: 'M2.5 6A1.5 1.5 0 0 1 4 4.5h4.6a1 1 0 0 1 .8.4L11 7h9a1.5 1.5 0 0 1 1.5 1.5V18a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 18z',
  folderOpen: 'M2.5 18.5V6A1.5 1.5 0 0 1 4 4.5h4.6a1 1 0 0 1 .8.4L11 7h7.5A1.5 1.5 0 0 1 20 8.5V11 M2.6 18.9L5.9 11.9A1.5 1.5 0 0 1 7.3 11H21a.9.9 0 0 1 .8 1.3l-3.2 6.4a1.5 1.5 0 0 1-1.3.8H3.2a.6.6 0 0 1-.6-.6z',
  deck: 'M7 4h11a2 2 0 0 1 2 2v10 M4.5 7.5h11a2 2 0 0 1 2 2V19a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 19z M8 12h6 M8 15.5h4',
  all: 'M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z',
  star: 'M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z',
  archive: 'M3.5 4.5h17v4h-17z M5 8.5V18a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 18V8.5 M10 12.5h4',
  volume: 'M11 5L6.5 9H3.5v6h3l4.5 4z M15.5 9a4 4 0 0 1 0 6 M18.5 6.5a7.5 7.5 0 0 1 0 11',
  stop: 'M8 8h8v8H8z',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z M12 9.2a2.8 2.8 0 1 1 0 5.6 2.8 2.8 0 0 1 0-5.6z',
  eyeOff: 'M3 3l18 18 M10.6 5.6A9 9 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16 16 0 0 1-2.9 3.6 M6.6 6.7C4 8.4 2.5 12 2.5 12S6 18.5 12 18.5a9 9 0 0 0 4.2-1 M9.9 9.9a2.8 2.8 0 0 0 4.2 4.2',
  headphones: 'M4 15v-3a8 8 0 0 1 16 0v3 M4 15a2 2 0 0 1 2-2h1v7H6a2 2 0 0 1-2-2z M20 15a2 2 0 0 0-2-2h-1v7h1a2 2 0 0 0 2-2z',
  exam: 'M8 4h8 M8 4a1 1 0 0 0-1 1v1h10V5a1 1 0 0 0-1-1 M7 5H6a1.5 1.5 0 0 0-1.5 1.5v12A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5v-12A1.5 1.5 0 0 0 18 5h-1 M8.5 12.5l2 2 4-4.5',
  share: 'M12 15V3.5 M7.5 8L12 3.5 16.5 8 M5 13v5.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V13',
  mic: 'M12 3.5a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0v-5a3 3 0 0 1 3-3z M6 11a6 6 0 0 0 12 0 M12 17v3.5',
  up: 'M12 19V5 M5.5 11.5L12 5l6.5 6.5',
  search: 'M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13z M15.5 15.5L20 20',
}
export function Icon({ name, size = 22, className = '' }: { name: keyof typeof P | string; size?: number; className?: string }) {
  return (
    <svg className={`svg-ico ${className}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={P[name] ?? ''} />
    </svg>
  )
}
