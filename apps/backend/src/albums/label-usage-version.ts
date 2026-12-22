import { createHash } from 'node:crypto';
import { ConflictException } from '@nestjs/common';

export type LabelKind = 'tag' | 'category';

export function labelUsageVersion(
  kind: LabelKind,
  id: string,
  label: { name: string; slug: string },
  links: { albumId: string; assignmentId: string }[],
) {
  // A fresh approval can recreate the same pair, even outside the preview.
  const assignments = links
    .map(({ albumId, assignmentId }) => [albumId, assignmentId])
    .sort();
  return createHash('sha256')
    .update(JSON.stringify([kind, id, label.name, label.slug, assignments]))
    .digest('hex');
}

export function requireUsageVersion(expected: string, current: string) {
  if (expected !== current) {
    throw new ConflictException({
      code: 'label_usage_changed',
      message:
        'Nhãn hoặc danh sách bộ ảnh đã thay đổi. Hãy kiểm tra và xác nhận lại.',
    });
  }
}
