/**
 * 063 (research R11): ZATCA documents are dated in Saudi time, whatever the clinic's own time zone. Saudi Arabia is UTC+3 all year with no daylight saving, so a
 * fixed offset is exact. The XML's IssueDate (BT-2) and IssueTime (KSA-25) and the QR's timestamp (tag 3) are all written from this one function and carry no
 * suffix - ZATCA reads a time without a suffix as Saudi local time. The XAdES SigningTime is a separate value and stays UTC with "Z".
 */
export const KSA_TIME_ZONE = 'Asia/Riyadh';
const KSA_UTC_OFFSET_MS = 3 * 60 * 60 * 1000;

export interface KsaStamp {
  /** `YYYY-MM-DD` in Saudi time. */
  date: string;
  /** `HH:mm:ss` in Saudi time. */
  time: string;
  /** `YYYY-MM-DDTHH:mm:ss` - the date and the time above joined, for the QR. */
  timestamp: string;
}

export const ksaStamp = (instant: Date): KsaStamp => {
  const iso = new Date(instant.getTime() + KSA_UTC_OFFSET_MS).toISOString();
  const date = iso.slice(0, 10);
  const time = iso.slice(11, 19);
  return { date, time, timestamp: `${date}T${time}` };
};
