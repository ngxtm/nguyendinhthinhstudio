import { useRouter } from 'next/navigation'
import { toast } from 'sonner'

export function useLabelCreated() {
  const router = useRouter()
  return (message: string, created: { aiScan?: { id: string } }) => {
    if (!created.aiScan) {
      toast.success(message)
      return
    }
    toast.success(message, {
      description: 'Đã đưa các bộ ảnh cũ vào hàng đợi quét.',
      duration: 6500,
      action: { label: 'Xem lượt quét', onClick: () => router.push('/admin/ai-suggestions?tab=scans') }
    })
  }
}
