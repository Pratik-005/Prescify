import { Emitter } from "@socket.io/redis-emitter";
import { Worker, type Job } from "bullmq";
import { prisma } from "@priscify/db";
import type { MedicationItem } from "@priscify/shared";
import {
  createLogger,
  signPrescriptionDownloadToken,
  uploadPrivatePdfToImageKit,
} from "@priscify/shared/server";
import { sendSmtpEmail } from "../lib/mailer";
import { renderPrescriptionPdfBuffer } from "../lib/pdfGenerator";
import { bullConnection, emitterRedis } from "../lib/redis";
import { deadLetterQueue, PRESCRIPTION_PDF_QUEUE_NAME } from "../queues";

const logger = createLogger("prescription-pdf-worker");
const ioEmitter = new Emitter(emitterRedis);

interface PrescriptionPdfPayload {
  clinicId: string;
  doctorId: string;
  appointmentId: string;
  prescriptionId: string;
}

export function createPrescriptionPdfWorker(): Worker<PrescriptionPdfPayload> {
  const appPublicUrl = (process.env.APP_PUBLIC_URL ?? "http://localhost").replace(/\/+$/, "");
  const rxSecret =
    process.env.PRESCRIPTION_DOWNLOAD_SECRET ?? "dev-rx-download-secret-minimum-32-chars";
  const downloadTtlDays = Number(process.env.PRESCRIPTION_DOWNLOAD_TTL_DAYS ?? 30);

  const worker = new Worker<PrescriptionPdfPayload>(
    PRESCRIPTION_PDF_QUEUE_NAME,
    async (job: Job<PrescriptionPdfPayload>) => {
      const { prescriptionId } = job.data;

      const prescription = await prisma.prescription.findUnique({
        where: { id: prescriptionId },
        include: {
          clinic: true,
          doctor: {
            select: { id: true, fullName: true, specialization: true, licenseNumber: true },
          },
          patient: {
            select: { id: true, mrn: true, fullName: true, email: true, gender: true },
          },
        },
      });

      if (!prescription) {
        logger.warn({ prescriptionId }, "Prescription not found; skipping PDF job");
        return;
      }

      if (prescription.pdfStatus === "READY" && prescription.imagekitFilePath) {
        logger.info({ prescriptionId }, "Prescription PDF already READY; skipping duplicate");
        return;
      }

      await prisma.prescription.update({
        where: { id: prescription.id },
        data: { pdfStatus: "PROCESSING", pdfError: null },
      });

      const medications = (prescription.medications ?? []) as unknown as MedicationItem[];
      const pdfBuffer = await renderPrescriptionPdfBuffer({
        prescriptionId: prescription.id,
        issuedAt: prescription.createdAt,
        clinicName: prescription.clinic.name,
        clinicAddress: prescription.clinic.address,
        clinicPhone: prescription.clinic.phone,
        doctorName: prescription.doctor.fullName,
        doctorSpecialization: prescription.doctor.specialization,
        doctorLicense: prescription.doctor.licenseNumber,
        patientName: prescription.patient.fullName,
        patientMrn: prescription.patient.mrn,
        patientGender: prescription.patient.gender,
        diagnosis: prescription.diagnosis,
        clinicalNotes: prescription.clinicalNotes,
        medications,
      });

      const uploaded = await uploadPrivatePdfToImageKit({
        buffer: pdfBuffer,
        fileName: `prescription-${prescription.id}.pdf`,
        folder: `/prescriptions/${prescription.clinicId}`,
      });

      await prisma.prescription.update({
        where: { id: prescription.id },
        data: {
          pdfStatus: "READY",
          imagekitFileId: uploaded.fileId,
          imagekitFilePath: uploaded.filePath,
          pdfGeneratedAt: new Date(),
          pdfError: null,
        },
      });

      const downloadToken = signPrescriptionDownloadToken(
        { sub: prescription.id, cid: prescription.clinicId },
        rxSecret,
        downloadTtlDays
      );
      const downloadUrl = `${appPublicUrl}/api/v1/prescriptions/download/${downloadToken}`;

      await sendSmtpEmail({
        to: prescription.patient.email,
        subject: `[${prescription.clinic.name}] Your Prescription PDF is Ready`,
        text: [
          `Hello ${prescription.patient.fullName},`,
          ``,
          `Your consultation with ${prescription.doctor.fullName} at ${prescription.clinic.name} is complete.`,
          `Download your private prescription PDF (valid for ${downloadTtlDays} days):`,
          `${downloadUrl}`,
        ].join("\n"),
        html: `
          <div style="font-family:sans-serif;max-width:560px;margin:0 auto;color:#0f172a;">
            <h2 style="color:#0f766e;">${prescription.clinic.name} — Prescription Ready</h2>
            <p>Hello <strong>${prescription.patient.fullName}</strong>,</p>
            <p>Your consultation with <strong>${prescription.doctor.fullName}</strong> is complete. Click below to securely download your prescription PDF:</p>
            <p>
              <a href="${downloadUrl}" style="display:inline-block;padding:10px 18px;background:#0f766e;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;">
                Download Prescription PDF
              </a>
            </p>
            <p style="font-size:12px;color:#64748b;">This secure link remains active for ${downloadTtlDays} days and issues a short-lived private download URL on each click.</p>
          </div>
        `,
      });

      await prisma.auditLog.create({
        data: {
          clinicId: prescription.clinicId,
          actorRole: "SYSTEM_WORKER",
          action: "PRESCRIPTION_PDF_READY",
          resourceType: "PRESCRIPTION",
          resourceId: prescription.id,
          metadata: { imagekitFileId: uploaded.fileId },
        },
      });

      ioEmitter
        .to(`clinic:${prescription.clinicId}:doctor:${prescription.doctorId}`)
        .emit("prescription:ready", {
          prescriptionId: prescription.id,
          appointmentId: prescription.appointmentId,
          pdfStatus: "READY",
        });

      ioEmitter.to(`clinic:${prescription.clinicId}:reception`).emit("queue:updated", {
        prescriptionId: prescription.id,
      });

      logger.info({ prescriptionId: prescription.id }, "Prescription PDF uploaded and emailed");
    },
    { connection: bullConnection, concurrency: 3 }
  );

  worker.on("failed", async (job, err) => {
    logger.error({ jobId: job?.id, attemptsMade: job?.attemptsMade, err }, "Prescription PDF job failed");
    if (job) {
      const isFinalFailure = job.attemptsMade >= (job.opts.attempts ?? 5);
      await prisma.prescription
        .update({
          where: { id: job.data.prescriptionId },
          data: {
            pdfStatus: isFinalFailure ? "FAILED" : "PENDING",
            pdfError: err.message.slice(0, 500),
          },
        })
        .catch(() => undefined);

      if (isFinalFailure) {
        await deadLetterQueue
          .add("dead-prescription-pdf", {
            sourceQueue: PRESCRIPTION_PDF_QUEUE_NAME,
            originalJobId: job.id,
            payload: job.data,
            error: err.message,
            failedAt: new Date().toISOString(),
          })
          .catch(() => undefined);
      }
    }
  });

  return worker;
}
