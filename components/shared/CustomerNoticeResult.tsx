interface CustomerNoticeResultProps {
  notice?: { info: string; link?: string };
}

/** Show manual delivery only when the gateway did not accept the message. */
export function CustomerNoticeResult({ notice }: CustomerNoticeResultProps) {
  if (!notice) {
    return null;
  }
  return (
    <span className="block">
      {notice.info}{" "}
      {notice.link && (
        <a
          className="underline font-semibold"
          href={notice.link}
          target="_blank"
          rel="noopener noreferrer"
        >
          Kirim via WhatsApp
        </a>
      )}
    </span>
  );
}
