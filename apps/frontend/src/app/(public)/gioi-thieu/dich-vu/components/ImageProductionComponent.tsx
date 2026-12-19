import { getPublicLocalization } from '@/lib/i18n/server'
import SitePhoto from '@/app/components/layout/SitePhoto'
import AnimatedContent from '@/app/components/common/AnimatedContent'

const img1 = 'services/ip-1.webp'
const img2 = 'services/ip-2.webp'
const img3 = 'services/ip-3.webp'

export default async function ImageProductionComponent() {
  const { t } = await getPublicLocalization()
  return (
    <div className="min-h-screen space-y-12 px-4 sm:px-6 md:px-8 lg:px-12">
      <AnimatedContent direction="vertical" duration={1.5} distance={250} threshold={0.1}>
        <div className="text-center">
          <p className="text-sm tracking-wide text-[#888888] dark:text-neutral-400">{t('ĐỘI SẢN XUẤT HÌNH ẢNH')}</p>
          <h2 className="text-4xl leading-tight font-bold sm:text-5xl lg:text-6xl xl:text-7xl">{t('Image Production')}</h2>
        </div>
        <div className="grid auto-rows-fr grid-cols-1 sm:grid-cols-3">
          <div className="relative aspect-[16/10] flex-shrink-0">
            <SitePhoto src={img1} alt={t('ip-1')} className="rounded-2xl" sizes="(min-width: 768px) 33vw, 100vw" />
          </div>
          <div className="my-auto space-y-4 text-center">
            <p className="text-2xl font-bold">
              {t('Lighting Setup')} <br /> {t('(Chuyên Gia Ánh Sáng)')}
            </p>
            <p className="px-8 text-sm text-[#929292]">
              {t('Trong Studio thì ánh sáng là rất quan trọng để có một bộ hình đẹp. Với việc sử dụng những thiết bị hiện đại nhất và khả năng điều chỉnh được mọi loại ánh sáng, người điều chỉnh ánh sáng của Tran Vu Bang Studio góp phần không nhỏ để tạo ra những bức ảnh chuẩn từ hình gốc')}
            </p>
          </div>
          <div className="relative aspect-[16/10] flex-shrink-0">
            <SitePhoto src={img2} alt={t('ip-1')} className="rounded-2xl" sizes="(min-width: 768px) 33vw, 100vw" />
          </div>
          <div className="my-auto space-y-4 text-center">
            <p className="text-2xl font-bold">
              {t('Photographer')} <br /> {t('(Chuyên Gia Chụp Ảnh)')}
            </p>
            <p className="px-8 text-sm text-[#929292]">
              {t('Photographer chính là người sẽ bấm máy, bắt lấy khoảnh khắc đẹp của nhân vật và quyết định bức ảnh có đạt đủ chuẩn hay chưa. Với sự hỗ trợ tuyệt đối từ các bộ phận khác, thiết bị tối tân và kinh nghiệm, kiến thức của chuyên gia, chắc chắn sẽ không bỏ lỡ bất kỳ giây phút thần thái nào.')}
            </p>
          </div>
          <div className="relative aspect-[16/10] flex-shrink-0">
            <SitePhoto src={img3} alt={t('ip-1')} className="rounded-2xl" sizes="(min-width: 768px) 33vw, 100vw" />
          </div>
          <div className="my-auto space-y-4 text-center">
            <p className="text-2xl font-bold">
              {t('Retoucher')} <br /> {t('(Chuyên Gia Sửa Ảnh)')}
            </p>
            <p className="px-8 text-sm text-[#929292]">
              {t('Với việc cập nhật các công nghệ chỉnh sửa ảnh hiện đại nhất trên thế giới và sự hỗ trợ của các thiết bị, phần mềm chỉnh sửa ảnh tốt nhất. Retoucher sẽ làm việc, tư vấn, thảo luận cùng khách hàng để tìm ra hướng chỉnh sửa bức ảnh phù hợp, đẹp, chuẩn nhất, từ đó cho ra đời bộ ảnh “như ý muốn”')}
            </p>
          </div>
        </div>
      </AnimatedContent>
    </div>
  )
}
