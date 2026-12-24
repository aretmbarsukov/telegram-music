import qrcode from 'qrcode-generator';

export const BOT_LINK = 'https://t.me/lunaa_musicbot';

/** A QR code as an SVG picture with its quiet zone. */
export function qrSvg(text) {
  const code = qrcode(0, 'M');
  code.addData(text);
  code.make();
  const count = code.getModuleCount();
  let path = '';
  for (let row = 0; row < count; row++) {
    for (let column = 0; column < count; column++) if (code.isDark(row, column)) path += `M${column + 3} ${row + 3}h1v1h-1z`;
  }
  return `<svg class="qr" viewBox="0 0 ${count + 6} ${count + 6}" shape-rendering="crispEdges" aria-hidden="true"><path fill="#fff" d="M0 0h${count + 6}v${count + 6}H0z"/><path fill="#0b0b10" d="${path}"/></svg>`;
}
