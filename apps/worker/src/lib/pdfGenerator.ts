import PDFDocument from "pdfkit";
import type { MedicationItem } from "@priscify/shared";

export interface PrescriptionPdfData {
  prescriptionId: string;
  issuedAt: Date;
  clinicName: string;
  clinicAddress?: string | null;
  clinicPhone?: string | null;
  doctorName: string;
  doctorSpecialization?: string | null;
  doctorLicense?: string | null;
  patientName: string;
  patientMrn: string;
  patientGender?: string | null;
  diagnosis: string;
  clinicalNotes?: string | null;
  medications: MedicationItem[];
}

export function renderPrescriptionPdfBuffer(data: PrescriptionPdfData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 48 });
    const chunks: Buffer[] = [];

    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", (err) => reject(err));

    // Clinic Header
    doc.fontSize(20).fillColor("#0F172A").text(data.clinicName, { align: "left" });
    const contactLine = [data.clinicAddress, data.clinicPhone].filter(Boolean).join(" | ");
    if (contactLine) {
      doc.fontSize(9.5).fillColor("#475569").text(contactLine);
    }
    doc.moveDown(0.5);
    doc.moveTo(48, doc.y).lineTo(547, doc.y).strokeColor("#CBD5E1").stroke();
    doc.moveDown(0.8);

    // Doctor & Metadata Row
    doc.fontSize(12).fillColor("#0F766E").text("PRESCRIPTION", { align: "left" });
    doc.moveDown(0.3);
    doc.fontSize(10).fillColor("#1E293B");
    doc.text(`Prescribing Physician: ${data.doctorName}`);
    if (data.doctorSpecialization || data.doctorLicense) {
      doc.text(
        `Specialization: ${data.doctorSpecialization ?? "General"}${
          data.doctorLicense ? `  |  Reg. No: ${data.doctorLicense}` : ""
        }`
      );
    }
    doc.text(`Date Issued: ${data.issuedAt.toUTCString()}`);
    doc.text(`Prescription Ref: ${data.prescriptionId}`);
    doc.moveDown(0.8);

    // Patient Info Box
    doc.fontSize(10).fillColor("#0F172A").text("Patient Details", { underline: true });
    doc.moveDown(0.2);
    doc.fontSize(10).fillColor("#334155");
    doc.text(`Name: ${data.patientName}    |    MRN: ${data.patientMrn}`);
    if (data.patientGender) {
      doc.text(`Gender: ${data.patientGender}`);
    }
    doc.moveDown(0.8);

    // Diagnosis
    doc.fontSize(11).fillColor("#0F172A").text("Diagnosis", { underline: true });
    doc.moveDown(0.2);
    doc.fontSize(10).fillColor("#1E293B").text(data.diagnosis);
    doc.moveDown(0.8);

    // Medications Table
    doc.fontSize(11).fillColor("#0F172A").text("Rx — Prescribed Medications", { underline: true });
    doc.moveDown(0.4);

    data.medications.forEach((med, index) => {
      doc.fontSize(10.5).fillColor("#0F172A").text(`${index + 1}. ${med.name} — ${med.dosage}`);
      doc
        .fontSize(9.5)
        .fillColor("#475569")
        .text(
          `   Frequency: ${med.frequency}  |  Duration: ${med.duration}${
            med.instructions ? `  |  Note: ${med.instructions}` : ""
          }`
        );
      doc.moveDown(0.35);
    });

    if (data.clinicalNotes) {
      doc.moveDown(0.5);
      doc.fontSize(11).fillColor("#0F172A").text("Clinical Advice / Follow-up", { underline: true });
      doc.moveDown(0.2);
      doc.fontSize(10).fillColor("#334155").text(data.clinicalNotes);
    }

    doc.moveDown(2);
    doc.fontSize(8.5).fillColor("#64748B").text("Generated electronically by Priscify Clinical Platform.", {
      align: "center",
    });

    doc.end();
  });
}
