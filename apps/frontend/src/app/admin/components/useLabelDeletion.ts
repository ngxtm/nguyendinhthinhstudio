'use client'

import { useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  ApiError,
  bulkRemoveCategoryFromAlbums,
  bulkRemoveTagFromAlbums,
  checkCategoryUsage,
  checkTagUsage,
  deleteCategory,
  deleteTag
} from '@/lib/api'
import { getAdminErrorMessage } from '../error-message'

const operations = {
  category: {
    name: 'danh mục',
    preview: checkCategoryUsage,
    detach: bulkRemoveCategoryFromAlbums,
    remove: deleteCategory
  },
  tag: { name: 'thẻ', preview: checkTagUsage, detach: bulkRemoveTagFromAlbums, remove: deleteTag }
}

type Kind = keyof typeof operations
type Label = { id: string }
type Usage = Awaited<ReturnType<(typeof operations)[Kind]['preview']>>

export function useLabelDeletion(kind: Kind, refreshList: () => Promise<void>) {
  const action = operations[kind]
  const [dialog, setDialog] = useState<{ label: Label; usage: Usage; usageChanged: boolean } | null>(null)
  const [pending, setPending] = useState(false)
  const request = useRef(0)

  async function open(label: Label, usageChanged = false) {
    const current = ++request.current
    try {
      const usage = await action.preview(label.id)
      if (request.current !== current) return
      // An older server cannot enforce this confirmation. Never submit a blind removal.
      if (!usage.labelName || !/^[a-f0-9]{64}$/.test(usage.usageVersion)) throw new Error('Incomplete label preview')
      setDialog({ label, usage, usageChanged })
    } catch {
      if (request.current !== current) return
      setDialog(null)
      toast.error(`Không thể kiểm tra tình trạng sử dụng của ${action.name}. Hãy thử lại.`)
    }
  }

  async function confirm(mode: 'remove' | 'detach') {
    if (!dialog || pending) return false
    const { label, usage } = dialog
    setPending(true)
    try {
      if (mode === 'detach') {
        const { removed } = await action.detach(label.id, usage.usageVersion)
        toast.success(`Đã gỡ ${action.name} khỏi ${removed} bộ ảnh.`)
        await open(label)
      } else {
        await action.remove(label.id, usage.usageVersion)
        toast.success(`Xóa ${action.name} thành công!`)
        setDialog(null)
      }
      await refreshList()
      return true
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        // A fresh preview always requires another explicit confirmation.
        await open(label, true)
        await refreshList()
        return true
      }
      toast.error(getAdminErrorMessage(error, `Không thể ${mode === 'detach' ? 'gỡ' : 'xóa'} ${action.name}.`))
      return false
    } finally {
      setPending(false)
    }
  }

  const modal = dialog && {
    ...dialog.usage,
    isOpen: true,
    isLoading: pending,
    itemName: dialog.usage.labelName,
    itemType: kind,
    title: `Xóa ${action.name}`,
    usageChanged: dialog.usageChanged,
    onClose: () => setDialog(null),
    onConfirm: () => confirm('remove'),
    onBulkRemove: dialog.usage.albumCount > 0 ? () => confirm('detach') : undefined
  }
  return { open, modal }
}
