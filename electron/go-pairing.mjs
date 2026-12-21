import QRCode from 'qrcode';

// 一次性链接只在主进程编码，工作台收到图片与手动配对码，不接触原始密钥。
export async function pairingImage({ url, code, expiresAt }, now = Date.now()) {
  const target = new URL(url);
  if (target.origin !== 'https://go.zmzai.cloud' || target.pathname !== '/pair' || target.search ||
      !/^#v1\.[A-Za-z0-9_-]{43}$/.test(target.hash) || !/^\d{8}$/.test(code) ||
      !Number.isFinite(expiresAt) || expiresAt <= now || expiresAt > now + 11 * 60_000) throw Error('无效的配对信息');
  const image = await QRCode.toDataURL(target.href, { errorCorrectionLevel: 'M', margin: 4, width: 320, color: { dark: '#14262a', light: '#ffffff' } });
  return { image, code, expiresAt };
}
