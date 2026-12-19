import SiteImages from '@/app/components/layout/SiteImages'
import { getPublicLocalization } from '@/lib/i18n/server'
import SitePhoto from '@/app/components/layout/SitePhoto'
import ProcedureHeroComponent from './components/ProcedureHeroComponent'
import MiddleProcedure from './components/MiddleProcedure'
import RightProcedure from './components/RightProcedure'
import LeftProcedure from './components/LeftProcedure'
import { createLocalizedPublicMetadata } from '@/lib/i18n/metadata'

const img = 'process/qt-1.webp'
const pic02l = 'process/qt-2.1.webp'
const pic02r = 'process/qt-2.2.webp'
const pic03 = 'process/qt-3.webp'
const pic04 = 'process/qt-4.webp'
const pic05 = 'process/qt-5.webp'
const pic06l = 'process/qt-6.1.webp'
const pic06r = 'process/qt-6.2.webp'
const pic07 = 'process/qt-7.webp'
const pic08 = 'process/qt-8.webp'
const pic09 = 'process/qt-9.webp'
const pic10 = 'process/qt-10.webp'
const pic11 = 'process/qt-11.webp'

export function generateMetadata() {
  return createLocalizedPublicMetadata({
    title: 'Quy trình chụp ảnh chuyên nghiệp | NDTStudio',
    description: 'Tham khảo quy trình phục vụ, chuẩn bị, chụp và hậu kỳ hình ảnh chuyên nghiệp tại NDTStudio.',
    path: '/gioi-thieu/quy-trinh'
  })
}

export default async function Procedure() {
  const { t } = await getPublicLocalization()
  return (
    <SiteImages section="process">
      <div className="pt-10 sm:pt-14">
        <ProcedureHeroComponent />
        {/* 01 */}
        <div className="my-10 flex max-h-screen flex-col items-center justify-center gap-8 px-4 md:flex-row md:px-8">
          {/* Number - Mobile: smaller, Desktop: large */}
          <p className="font-montserrat text-9xl font-bold text-[#d8d8d8]">01</p>

          {/* Content - Mobile: full width, Desktop: limited width */}
          <div className="w-full space-y-4 md:max-w-1/3">
            <h2 className="text-5xl font-bold text-gray-800 dark:text-gray-100">{t('TIẾP ĐÓN KHÁCH HÀNG')}</h2>
            <p className="text-base leading-relaxed text-gray-600 dark:text-gray-300">
              {t('Khách hàng sẽ được đón tiếp và hướng dẫn vào khu vực phòng chờ của studio trước khi vào set chụp. Vì các khu vực trong stu khá rộng và từng khu vực đều hoạt động trong quá trình vận hành nên khách hàng cũng sẽ có những khu vực đặc thù dành riêng trong lúc chờ đợi để được thoải mái nhất.')}
            </p>
          </div>

          {/* Image - Mobile: moderate height, Desktop: full screen height */}
          <div className="relative aspect-[3/4] w-80 flex-shrink-0 overflow-hidden rounded-xl md:w-1/4">
            <SitePhoto src={img} alt={t('procedure')} />
          </div>
        </div>

        <MiddleProcedure
          number="02"
          title={t('MAKEUP & LÀM TÓC')}
          description={t('Chuyên viên Make Up và Hair Stylist sẽ tiến hành make up và làm tóc cho khách hàng. Thời gian cho Make up & Làm tóc sẽ dao động trong vòng 2 tiếng.')}
          leftImage={pic02l}
          rightImage={pic02r}
        />
        <RightProcedure
          number="03"
          title={t('CHỤP ẢNH')}
          description={t('Chuyên viên Make Up và Hair Stylist sẽ tiến hành make up và làm tóc cho khách hàng. Thời gian cho Make up & Làm tóc sẽ dao động trong vòng 2 tiếng.')}
          image={pic03}
        />
        <LeftProcedure
          number="04"
          title={t('TEST ĐÈN')}
          description={t('Khi make up và làm tóc hoàn tất, chuyên viên Lighting sẽ thực hiện kiểm tra ánh sáng để đảm bảo rằng khách hàng sẽ có được những bức ảnh đẹp nhất trong quá trình chụp. Chuyên viên Lighting, Photo và Retouch sẽ cùng nhau test đèn trong giai đoạn này để thảo luận mang đến một bộ hình đẹp nhất cho khách hàng.')}
          image={pic04}
        />
        <RightProcedure
          number="05"
          title={t('ON SET')}
          description={t('Tiếp theo, chúng tôi mang đến một quá trình chụp ảnh chuyên nghiệp và tận hưởng. Với sự hỗ trợ của đội ngũ nhiếp ảnh gia tài năng và trang thiết bị hiện đại, chúng tôi tạo ra những bức ảnh chất lượng cao, với ánh sáng tốt nhất và các góc chụp độc đáo. Thời gian chụp sẽ dao động trong vòng 45 phút – 1 tiếng.')}
          image={pic05}
        />
        <MiddleProcedure
          number="06"
          title={t('CHỈNH TÓC, MAKEUP TRONG SET CHỤP')}
          description={t('Trong quá trình chụp, chuyên viên Make-Up & Làm Tóc sẽ tiếp tục theo dõi và chỉnh sửa kiểu tóc cũng như lớp trang điểm để đảm bảo rằng khách hàng luôn xinh đẹp nhất.')}
          leftImage={pic06l}
          rightImage={pic06r}
        />
        <LeftProcedure
          number="07"
          title={t('TAKE CARE TRONG SET CHỤP')}
          description={t('Stylist sẽ luôn take care khách hàng trong quá trình chụp để đảm bảo rằng khách hàng luôn cảm thấy thoải mái và nhận được sự hỗ trợ từ ekip bất cứ lúc nào.')}
          image={pic07}
        />
        <RightProcedure
          number="08"
          title={t('STYLIST HƯỚNG DẪN TẠO DÁNG')}
          description={t('Chuyên viên tạo dáng chuyên nghiệp này sẽ hướng dẫn cũng như giúp khách hàng có được những pose dáng đẹp nhất, thần thái và chuyên nghiệp nhất.')}
          image={pic08}
        />
        <LeftProcedure
          number="09"
          title={t('CHỌN LỌC HÌNH ẢNH')}
          description={t('Chúng tôi luôn lắng nghe và tạo dựng mối quan hệ gần gũi với khách hàng để đảm bảo rằng mỗi buổi chụp đều phản ánh đúng bản sắc và cá nhân của họ. Chuyên viên chăm sóc khách hàng những người có chuyên môn trong lĩnh vực sẽ chọn lọc ra những hình ảnh đẹp nhất để trình cho khách hàng. Từ đó họ sẽ dễ dàng chọn lựa ra những bức ảnh ưng ý và theo mong muốn của bản thân.')}
          image={pic09}
        />
        <RightProcedure
          number="10"
          title={t('DEMO HÌNH ẢNH')}
          description={t('Sau khi buổi chụp kết thúc, khách hàng sẽ chọn một bức ảnh bất kỳ để làm mẫu và chỉnh sửa. Chuyên viên Retouch dành thời gian để chỉnh sửa và tạo hiệu ứng chuyên nghiệp cho từng bức ảnh theo yêu cầu và mong muốn của khách.')}
          image={pic10}
        />
        <LeftProcedure
          number="11"
          title={t('FINAL')}
          description={t('Nhận thành phẩm cuối cùng theo hình Offline hoặc Online.')}
          image={pic11}
        />
      </div>
    </SiteImages>
  )
}
