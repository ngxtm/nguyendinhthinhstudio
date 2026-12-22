import { businessProfile } from '@/config/business'
import { getPublicLocalization } from '@/lib/i18n/server'
import { BsTiktok } from 'react-icons/bs'
import { FaFacebookF, FaPhoneAlt, FaTiktok } from 'react-icons/fa'
import { MdEmail } from 'react-icons/md'

export default async function Support() {
  const { t } = await getPublicLocalization()
  return (
    <div className="flex flex-col gap-6 mt-6">
      <div className="flex md:flex-row flex-col justify-center gap-4">
        <div className="flex flex-col justify-center items-center gap-4 p-6 border-[#888888] border-2 rounded-3xl md:w-[65vh] md:h-[32vh]">
          <a
            href="tel:+84983885473"
            target="_blank"
            rel="noopener noreferrer"
            className="group flex justify-center items-center bg-white hover:bg-green-600 dark:bg-neutral-950 hover:shadow-lg border-[#585858] border-2 hover:border-0 rounded-full w-16 h-16 text-[#585858] hover:text-white dark:text-neutral-300 hover:scale-110 transition-all duration-300 cursor-pointer"
            title="HOTLINE"
          >
            <span className="text-3xl group-hover:scale-110 transition-transform duration-200">
              <FaPhoneAlt />
            </span>
          </a>
          <div className="text-center">
            <h3 className="mb-2 font-bold text-[#585858] dark:text-neutral-300 text-2xl">{t('Tổng Đài CSKH')}</h3>
            <p className="mb-2 text-gray-600 dark:text-gray-300">{t('Thời gian trực tuyến: 07:00 – 24:00')}</p>
            <p className="text-gray-600 dark:text-gray-300">
              {t('Hoặc bạn muốn')}{' '}
              <a href="https://zalo.me/0983885473" className="text-blue-500 hover:underline">
                {t('CHAT ZALO')}
              </a>
            </p>
          </div>
        </div>
        <div className="flex flex-col justify-center items-center gap-4 p-6 border-[#888888] border-2 rounded-3xl md:w-[65vh] md:h-[32vh]">
          <a
            href="https://www.tiktok.com/@nguyendinhthinhstudio"
            target="_blank"
            rel="noopener noreferrer"
            className="group flex justify-center items-center bg-white hover:bg-black dark:bg-neutral-950 hover:shadow-lg border-[#585858] border-2 hover:border-0 rounded-full w-16 h-16 text-[#585858] hover:text-white dark:text-neutral-300 hover:scale-110 transition-all duration-300 cursor-pointer"
            title="HOTLINE"
          >
            <span className="text-3xl group-hover:scale-110 transition-transform duration-200">
              <FaTiktok />
            </span>
          </a>
          <div className="text-center">
            <h3 className="mb-2 font-bold text-[#585858] dark:text-neutral-300 text-2xl">{t('Tiktok Channel')}</h3>
            <p className="mb-2 text-gray-600 dark:text-gray-300">{t('Thời gian trực tuyến: 24/7')}</p>
          </div>
        </div>
      </div>
      <div className="flex md:flex-row flex-col justify-center gap-4">
        <div className="flex flex-col justify-center items-center gap-4 p-6 border-[#888888] border-2 rounded-3xl md:w-[65vh] md:h-[32vh]">
          <div className="flex flex-col justify-center items-center gap-4">
            <a
              href="https://www.facebook.com/nguyendinhthinhstudio"
              target="_blank"
              rel="noopener noreferrer"
              className="group flex justify-center items-center bg-white hover:bg-[#0866ff] dark:bg-neutral-950 hover:shadow-lg border-[#585858] border-2 hover:border-0 rounded-full w-16 h-16 text-[#585858] hover:text-white dark:text-neutral-300 hover:scale-110 transition-all duration-300 cursor-pointer"
              title="HOTLINE"
            >
              <span className="text-3xl group-hover:scale-110 transition-transform duration-200">
                <FaFacebookF />
              </span>
            </a>
            <h3 className="mb-2 font-bold text-[#585858] dark:text-neutral-300 text-2xl">Facebook Fanpage</h3>
            <p className="mb-2 text-gray-600 dark:text-gray-300">{t('Thời gian trực tuyến: 24/7')}</p>
          </div>
        </div>
        {businessProfile.email && (
          <div className="flex flex-col justify-center items-center gap-4 p-6 border-[#888888] border-2 rounded-3xl md:w-[65vh] md:h-[32vh]">
            <div className="flex flex-col justify-center items-center gap-1">
              <a
                href={`mailto:${businessProfile.email}`}
                target="_blank"
                rel="noopener noreferrer"
                className="group flex justify-center items-center bg-white hover:bg-[#ea4335] dark:bg-neutral-950 hover:shadow-lg border-[#585858] border-2 hover:border-0 rounded-full w-16 h-16 text-[#585858] hover:text-white dark:text-neutral-300 hover:scale-110 transition-all duration-300 cursor-pointer"
                title="Email"
              >
                <span className="text-3xl group-hover:scale-110 transition-transform duration-200">
                  <MdEmail />
                </span>
              </a>
              <h3 className="mb-2 font-bold text-[#585858] dark:text-neutral-300 text-2xl">Email</h3>
              <p className="mb-2 text-gray-600 dark:text-gray-300">{t('Thời gian trực tuyến: 24/7')}</p>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
