import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  addDailyStat,
  contactChannels,
  type ContactChannel,
  vietnamDay,
} from './daily-stat';

@Injectable()
export class StatsService {
  constructor(private readonly prisma: PrismaService) {}

  recordClick(channel: ContactChannel, albumSlug?: string) {
    return addDailyStat(this.prisma, channel, albumSlug);
  }

  async getContactReport(days: number) {
    const today = vietnamDay();
    const start = new Date(today);
    start.setUTCDate(start.getUTCDate() - (days - 1));
    const from = start.toISOString().slice(0, 10);

    const [{ since }] = await this.prisma.$queryRaw<
      { since: string | null }[]
    >`SELECT min(day)::text AS since FROM "DailyStat"`;
    const totals = await this.prisma.$queryRaw<
      { action: ContactChannel; clicks: number }[]
    >`
      SELECT action, SUM(count)::int AS clicks
      FROM "DailyStat"
      WHERE day BETWEEN ${from}::date AND ${today}::date AND action <> 'view'
      GROUP BY action`;
    const albums = await this.prisma.$queryRaw<
      {
        id: string;
        title: string;
        slug: string;
        clicks: number;
        views: number;
      }[]
    >`
      SELECT a.id, a.title, a.slug,
        SUM(s.count) FILTER (WHERE s.action <> 'view')::int AS clicks,
        COALESCE(SUM(s.count) FILTER (WHERE s.action = 'view'), 0)::int AS views
      FROM "DailyStat" s
      JOIN "Album" a ON a.id = s."albumId" AND a."deleteStatus" = 'active'
      WHERE s.day BETWEEN ${from}::date AND ${today}::date
      GROUP BY a.id
      HAVING COUNT(*) FILTER (WHERE s.action <> 'view') > 0
      ORDER BY clicks DESC, a.id
      LIMIT 10`;

    const channels = Object.fromEntries(
      contactChannels.map((channel) => [
        channel,
        totals.find(({ action }) => action === channel)?.clicks ?? 0,
      ]),
    ) as Record<ContactChannel, number>;

    return { days, since, channels, albums };
  }
}
