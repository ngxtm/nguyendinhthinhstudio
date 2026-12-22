import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';
import { IMAGE_UPLOAD_OPERATOR_SMOKE_HEADER_NAME } from './images/image-upload-ingress';

export function apiCorsOptions(
  allowedOrigins: string | undefined,
): CorsOptions {
  return {
    origin: (allowedOrigins ?? 'http://localhost:3001')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Authorization',
      'Content-Type',
      IMAGE_UPLOAD_OPERATOR_SMOKE_HEADER_NAME,
    ],
    credentials: false,
  };
}
