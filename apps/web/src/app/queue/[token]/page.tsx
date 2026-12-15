import { PatientQueueClient } from "./PatientQueueClient";

export default async function PatientQueuePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <PatientQueueClient token={token} />;
}
