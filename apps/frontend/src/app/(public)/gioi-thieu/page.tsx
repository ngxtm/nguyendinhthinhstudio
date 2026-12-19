import SiteImages from '@/app/components/layout/SiteImages'
import { getPublicLocalization } from '@/lib/i18n/server'
import SitePhoto from '@/app/components/layout/SitePhoto'
import Link from 'next/link'
import { createLocalizedPublicMetadata } from '@/lib/i18n/metadata'

const gioiThieuImg = 'about/gioi-thieu-1.webp'
const gioiThieuImg2 = 'about/gioi-thieu-2.webp'

export function generateMetadata() {
  return createLocalizedPublicMetadata({
    title: 'Giới thiệu NDTStudio',
    description:
      'Tìm hiểu về NDTStudio, đội ngũ và định hướng sản xuất hình ảnh chuyên nghiệp tại Nha Trang.',
    path: '/gioi-thieu'
  })
}

export default async function About() {
  const { t } = await getPublicLocalization()
  return (
    <SiteImages section="about">
      <div className="space-y-20">
        <div className="relative h-[50vh]">
          <SitePhoto src={gioiThieuImg} alt={t('gioi-thieu')} priority sizes="100vw" />
          <div className="absolute inset-0 bg-black/40" />
          <div className="absolute inset-0 flex items-center justify-center px-6">
            <h1 className="mx-auto max-w-[92vw] text-center text-2xl leading-tight font-medium text-balance break-words text-white sm:max-w-3xl sm:text-4xl md:max-w-4xl md:text-5xl lg:text-6xl">
              {t('Chào mừng bạn đến với thế giới nhiếp ảnh của')} <span className="font-bold">NDTStudio</span>
            </h1>
          </div>
        </div>
        <div className="mx-auto flex max-h-[4000px] max-w-[3200px] flex-col items-center gap-10 px-4 md:flex-row md:items-start md:gap-16">
          <div className="order-2 w-full md:order-1 md:w-[55%]">
            <div className="relative aspect-[4/3] w-full overflow-hidden rounded-[24px] md:aspect-[16/12]">
              <SitePhoto src={gioiThieuImg2} alt={t('gioi-thieu')} sizes="(min-width: 768px) 55vw, 100vw" />
            </div>
          </div>
          <div className="order-1 my-auto w-full md:order-2 md:w-[45%]">
            <h3 className="text-2xl tracking-tight md:text-5xl">{t('About')}</h3>
            <h2 className="mt-2 text-2xl leading-tight font-bold text-balance md:text-5xl">NDTStudio</h2>
            <p className="mt-6 text-xs leading-relaxed text-neutral-700 dark:text-neutral-200 md:text-sm">
              {t('Nhằm đáp ứng nhu cầu ngày một đa dạng và nâng cao trải nghiệm sử dụng dịch vụ của khách hàng. NDTStudio đã phát triển mạnh mẽ hơn qua Website và MXH. Hình thành quy trình với các quy chuẩn chuyên nghiệp về sản xuất hình ảnh, trở thành một trong những hệ sinh thái lớn mạnh hơn bao giờ hết. Bao gồm các mảng liên đới, hỗ trợ lẫn nhau trong việc sản xuất hình ảnh, truyền thông và đa phương tiện.')}
            </p>
            <p className="mt-4 text-xs leading-relaxed text-neutral-700 dark:text-neutral-200 md:text-sm">
              {t('Với đội ngũ nhân sự dày dặn kinh nghiệm từ 5–10 năm, quy tụ đầy đủ các vị trí từ nhiếp ảnh gia, quay phim, kỹ thuật ánh sáng, stylist đến hậu kỳ, chúng tôi đáp ứng trọn vẹn mọi nhu cầu từ gói cơ bản đến các giải pháp sản xuất hình ảnh cao cấp. Mỗi dự án được vận hành theo quy trình chuẩn mực, phong cách phục vụ tinh tế, bảo chứng chất lượng của một studio tầm cỡ.')}
            </p>

            <Link href="/thu-vien">
              <button className="group mt-4 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full border border-neutral-300 dark:border-neutral-700 bg-white/90 dark:bg-neutral-950/90 px-4 py-3 text-sm font-medium text-neutral-900 dark:text-neutral-100 shadow-sm backdrop-blur transition-all duration-200 hover:bg-neutral-900 hover:text-white focus:ring-2 focus:ring-neutral-400 focus:outline-none active:scale-[.98] sm:w-auto">
                {t('THAM KHẢO THÊM HÌNH ẢNH')}{' '}
                <span className="transition-transform duration-300 group-hover:translate-x-1">→</span>
              </button>
            </Link>
          </div>
        </div>
      </div>
    </SiteImages>
  )
}
