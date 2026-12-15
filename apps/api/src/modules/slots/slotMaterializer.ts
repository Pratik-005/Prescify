import { prisma } from "@priscify/db";
import { NotFoundError } from "@priscify/shared";
import { parseSlotDateOnly, zonedDateTimeToUtc } from "../../lib/timezone";

export async function ensureDailySlotsForClinic(
  clinicId: string,
  dateStr: string,
  doctorId?: string
): Promise<void> {
  const clinic = await prisma.clinic.findUnique({
    where: { id: clinicId },
    select: { id: true, timezone: true },
  });
  if (!clinic) {
    throw new NotFoundError("CLINIC_NOT_FOUND", "Clinic not found");
  }

  const templates = await prisma.doctorSessionTemplate.findMany({
    where: {
      clinicId,
      isActive: true,
      ...(doctorId ? { doctorId } : {}),
      doctor: { isActive: true },
    },
  });

  if (templates.length === 0) {
    return;
  }

  const slotDate = parseSlotDateOnly(dateStr);

  await prisma.doctorSlot.createMany({
    data: templates.map((tpl) => ({
      clinicId,
      doctorId: tpl.doctorId,
      templateId: tpl.id,
      slotDate,
      sessionType: tpl.sessionType,
      startsAt: zonedDateTimeToUtc(dateStr, tpl.startTime, clinic.timezone),
      endsAt: zonedDateTimeToUtc(dateStr, tpl.endTime, clinic.timezone),
      maxCapacity: tpl.maxCapacity,
      bookedCount: 0,
      nextTokenNumber: 1,
      status: "AVAILABLE",
    })),
    skipDuplicates: true,
  });
}
