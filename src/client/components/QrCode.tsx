import { useEffect, useState } from "react";
import QRCode from "qrcode";

export function QrCode({ url, size = 200 }: { url: string; size?: number }) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(url, { width: size, margin: 1 }).then((result) => {
      if (!cancelled) setDataUrl(result);
    });
    return () => {
      cancelled = true;
    };
  }, [url, size]);

  if (!dataUrl) return null;
  return <img src={dataUrl} width={size} height={size} alt={`QR code to join at ${url}`} />;
}
