import bcrypt from "bcryptjs";
import { prisma } from "./index";

async function seed() {
  const demoPasswordHash = await bcrypt.hash("Priscify@123", 12);

  const clinicA = await prisma.clinic.upsert({
    where: { slug: "sunrise-health" },
    update: {},
    create: {
      name: "Sunrise Health Clinic",
      slug: "sunrise-health",
      timezone: "Asia/Kolkata",
      address: "14 MG Road, Bengaluru",
      phone: "+91-80-4112-9000",
      defaultConsultMinutes: 10,
      status: "ACTIVE",
    },
  });

  const clinicB = await prisma.clinic.upsert({
    where: { slug: "metro-care" },
    update: {},
    create: {
      name: "Metro Care Polyclinic",
      slug: "metro-care",
      timezone: "Asia/Kolkata",
      address: "88 Link Road, Mumbai",
      phone: "+91-22-2600-7700",
      defaultConsultMinutes: 12,
      status: "ACTIVE",
    },
  });

  await prisma.user.upsert({
    where: { email: "admin@sunrise.local" },
    update: {},
    create: {
      clinicId: clinicA.id,
      email: "admin@sunrise.local",
      passwordHash: demoPasswordHash,
      fullName: "Anita Deshmukh",
      role: "ADMIN",
    },
  });

  await prisma.user.upsert({
    where: { email: "reception@sunrise.local" },
    update: {},
    create: {
      clinicId: clinicA.id,
      email: "reception@sunrise.local",
      passwordHash: demoPasswordHash,
      fullName: "Priya Nair",
      role: "RECEPTIONIST",
    },
  });

  const drSharma = await prisma.user.upsert({
    where: { email: "sharma@sunrise.local" },
    update: {},
    create: {
      clinicId: clinicA.id,
      email: "sharma@sunrise.local",
      passwordHash: demoPasswordHash,
      fullName: "Dr. Rohan Sharma",
      role: "DOCTOR",
      specialization: "General Medicine",
      licenseNumber: "KMC-48219",
      avgConsultMinutes: 10,
    },
  });

  const drMehta = await prisma.user.upsert({
    where: { email: "mehta@sunrise.local" },
    update: {},
    create: {
      clinicId: clinicA.id,
      email: "mehta@sunrise.local",
      passwordHash: demoPasswordHash,
      fullName: "Dr. Kavita Mehta",
      role: "DOCTOR",
      specialization: "Pediatrics",
      licenseNumber: "KMC-51903",
      avgConsultMinutes: 12,
    },
  });

  await prisma.user.upsert({
    where: { email: "admin@metro.local" },
    update: {},
    create: {
      clinicId: clinicB.id,
      email: "admin@metro.local",
      passwordHash: demoPasswordHash,
      fullName: "Vikram Kulkarni",
      role: "ADMIN",
    },
  });

  const schedules = [
    { doctorId: drSharma.id, sessionType: "MORNING" as const, startTime: "09:00", endTime: "13:00", maxCapacity: 20 },
    { doctorId: drSharma.id, sessionType: "EVENING" as const, startTime: "17:00", endTime: "21:00", maxCapacity: 15 },
    { doctorId: drMehta.id, sessionType: "MORNING" as const, startTime: "09:30", endTime: "13:00", maxCapacity: 18 },
    { doctorId: drMehta.id, sessionType: "AFTERNOON" as const, startTime: "14:00", endTime: "16:30", maxCapacity: 12 },
  ];

  for (const s of schedules) {
    await prisma.doctorSessionTemplate.upsert({
      where: {
        doctorId_sessionType: {
          doctorId: s.doctorId,
          sessionType: s.sessionType,
        },
      },
      update: {},
      create: {
        clinicId: clinicA.id,
        doctorId: s.doctorId,
        sessionType: s.sessionType,
        startTime: s.startTime,
        endTime: s.endTime,
        maxCapacity: s.maxCapacity,
        isActive: true,
      },
    });
  }

  await prisma.patient.upsert({
    where: { clinicId_email: { clinicId: clinicA.id, email: "aarav.patel@example.com" } },
    update: {},
    create: {
      clinicId: clinicA.id,
      mrn: "MRN-SUN-0001",
      fullName: "Aarav Patel",
      email: "aarav.patel@example.com",
      phone: "+91-9876543210",
      gender: "MALE",
    },
  });

  console.log("Seed completed: 2 clinics, staff, session templates, and sample patient ready.");
  console.log("SUPER_ADMIN is provisioned via /forgot-password using SUPER_ADMIN_EMAIL in .env.");
}

seed()
  .catch((error) => {
    console.error("Seed failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
