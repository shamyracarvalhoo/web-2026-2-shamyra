import { randomUUID } from 'node:crypto';
import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { AppError } from './domain.mjs';
export function awsPhotos(bucket = process.env.PHOTOS_BUCKET) {
  const s3 = new S3Client({});
  return {
    async upload(userId, size) {
      const imageKey = `objects/${userId}/${randomUUID()}.jpg`;
      return { imageKey, uploadUrl: await getSignedUrl(s3, new PutObjectCommand({ Bucket: bucket, Key: imageKey, ContentType: 'image/jpeg', ContentLength: size }), { expiresIn: 300 }) };
    },
    async read(key) { return getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 3600 }); },
    async verify(key) {
      try {
        const file = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        if (file.ContentType !== 'image/jpeg' || file.ContentLength > 2 * 1024 * 1024) throw new Error('size');
      } catch { throw new AppError(400, 'Fotografia indisponível ou inválida. Envie novamente.'); }
    },
  };
}
