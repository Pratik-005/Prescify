function extractParts(date: Date, timeZone: string) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = formatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== "literal") {
      map[part.type] = part.value;
    }
  }
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(map.hour),
    minute: Number(map.minute),
    second: Number(map.second),
  };
}

export function getClinicDateString(timeZone: string, reference = new Date()): string {
  const parts = extractParts(reference, timeZone);
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

export function zonedDateTimeToUtc(dateStr: string, timeStr: string, timeZone: string): Date {
  const [yStr, mStr, dStr] = dateStr.split("-");
  const [hhStr, mmStr] = timeStr.split(":");
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  const hour = Number(hhStr);
  const minute = Number(mmStr);

  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const parts1 = extractParts(new Date(utcGuess), timeZone);
  const tzAsUtc1 = Date.UTC(
    parts1.year,
    parts1.month - 1,
    parts1.day,
    parts1.hour,
    parts1.minute,
    parts1.second,
    0
  );
  const offset1 = tzAsUtc1 - utcGuess;
  const candidate = utcGuess - offset1;

  const parts2 = extractParts(new Date(candidate), timeZone);
  const tzAsUtc2 = Date.UTC(
    parts2.year,
    parts2.month - 1,
    parts2.day,
    parts2.hour,
    parts2.minute,
    parts2.second,
    0
  );
  const offset2 = tzAsUtc2 - candidate;

  return new Date(utcGuess - offset2);
}

export function parseSlotDateOnly(dateStr: string): Date {
  return new Date(`${dateStr}T00:00:00.000Z`);
}

export function formatSlotDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}
