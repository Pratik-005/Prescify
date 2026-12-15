import ImageKit, { toFile } from "@imagekit/nodejs";

export interface ImageKitConfig {
  privateKey: string;
  urlEndpoint: string;
}

export function getImageKitConfigFromEnv(): ImageKitConfig {
  const privateKey = process.env.IMAGEKIT_PRIVATE_KEY?.trim() ?? "";
  const urlEndpoint = (process.env.IMAGEKIT_URL_ENDPOINT?.trim() ?? "").replace(/\/+$/, "");
  if (!privateKey || !urlEndpoint) {
    throw new Error(
      "ImageKit configuration is incomplete (IMAGEKIT_PRIVATE_KEY and IMAGEKIT_URL_ENDPOINT required)"
    );
  }
  return { privateKey, urlEndpoint };
}

export async function uploadPrivatePdfToImageKit(opts: {
  buffer: Buffer;
  fileName: string;
  folder: string;
}): Promise<{ fileId: string; filePath: string }> {
  const cfg = getImageKitConfigFromEnv();
  const client = new ImageKit({ privateKey: cfg.privateKey });

  const uploadable = await toFile(opts.buffer, opts.fileName, {
    type: "application/pdf",
  });

  const uploaded = await client.files.upload({
    file: uploadable,
    fileName: opts.fileName,
    folder: opts.folder,
    isPrivateFile: true,
    useUniqueFileName: false,
  });

  if (!uploaded.fileId || !uploaded.filePath) {
    throw new Error("ImageKit upload did not return fileId and filePath");
  }

  return {
    fileId: uploaded.fileId,
    filePath: uploaded.filePath,
  };
}

export function buildSignedImageKitUrl(filePath: string, expiresInSeconds = 120): string {
  const cfg = getImageKitConfigFromEnv();
  const client = new ImageKit({ privateKey: cfg.privateKey });
  return client.helper.buildSrc({
    src: filePath,
    urlEndpoint: cfg.urlEndpoint,
    signed: true,
    expiresIn: expiresInSeconds,
  });
}
