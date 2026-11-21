'use client'

import { useState, useEffect } from 'react'
import { Plus, Edit2, Trash2, Search } from 'lucide-react'
import { toast } from 'sonner'
import {
  getCategories,
  createCategory,
  updateCategory,
  deleteCategory,
  checkCategoryUsage,
  bulkRemoveCategoryFromAlbums,
  generateSlug,
  type Category,
  type CreateCategoryDto
} from '@/lib/api'
import DeleteConfirmModal from '../components/DeleteConfirmModal'
import ContentTranslationButton from '../components/ContentTranslationDialog'
import SearchableCombobox from '../components/SearchableCombobox'
import { getAdminErrorMessage } from '../error-message'

export default function CategoriesPage() {
  const [categories, setCategories] = useState<Category[]>([])
  const [loading, setLoading] = useState(true)
  const [searchQuery, setSearchQuery] = useState('')
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false)
  const [editingCategory, setEditingCategory] = useState<Category | null>(null)
  const [deletingCategory, setDeletingCategory] = useState<{
    category: Category
    usage: { isUsed: boolean; albumCount: number; albums: any[] }
  } | null>(null)
  const [formData, setFormData] = useState<CreateCategoryDto>({
    name: '',
    slug: '',
    description: '',
    parentId: undefined,
    showInNavigation: false,
    navigationOrder: 0
  })
  const [isSubmitting, setIsSubmitting] = useState(false)

  useEffect(() => {
    loadCategories()
  }, [])

  async function loadCategories() {
    try {
      setLoading(true)
      const data = await getCategories(true)
      setCategories(data)
    } catch (error) {
      console.error('Failed to load categories:', error)
      toast.error('Không thể tải danh sách danh mục')
    } finally {
      setLoading(false)
    }
  }

  const filteredCategories = categories.filter(
    cat =>
      cat.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      cat.slug.toLowerCase().includes(searchQuery.toLowerCase())
  )

  function handleOpenCreateModal() {
    setEditingCategory(null)
    setFormData({
      name: '',
      slug: '',
      description: '',
      parentId: undefined,
      showInNavigation: false,
      navigationOrder: 0
    })
    setIsModalOpen(true)
  }

  function handleOpenEditModal(category: Category) {
    setEditingCategory(category)
    setFormData({
      name: category.name,
      slug: category.slug,
      description: category.description || '',
      parentId: category.parentId || undefined,
      showInNavigation: category.showInNavigation,
      navigationOrder: category.navigationOrder
    })
    setIsModalOpen(true)
  }

  function handleNameChange(name: string) {
    setFormData({
      ...formData,
      name,
      slug: generateSlug(name)
    })
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setIsSubmitting(true)

    try {
      if (editingCategory) {
        await updateCategory(editingCategory.id, formData)
        toast.success('Cập nhật danh mục thành công!')
      } else {
        await createCategory(formData)
        toast.success('Tạo danh mục thành công!')
      }
      setIsModalOpen(false)
      loadCategories()
    } catch (error: any) {
      console.error('Error:', error)
      toast.error(getAdminErrorMessage(error, 'Có lỗi xảy ra'))
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleDeleteClick(category: Category) {
    try {
      const usage = await checkCategoryUsage(category.id)
      setDeletingCategory({ category, usage })
      setIsDeleteModalOpen(true)
    } catch (error) {
      console.error('Error checking usage:', error)
      toast.error('Không thể kiểm tra tình trạng sử dụng của danh mục')
    }
  }

  async function handleConfirmDelete() {
    if (!deletingCategory) return

    setIsSubmitting(true)
    try {
      await deleteCategory(deletingCategory.category.id)
      toast.success('Xóa danh mục thành công!')
      setIsDeleteModalOpen(false)
      setDeletingCategory(null)
      loadCategories()
    } catch (error: any) {
      console.error('Error:', error)
      toast.error(getAdminErrorMessage(error, 'Không thể xóa danh mục'))
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleBulkRemove(): Promise<boolean> {
    if (!deletingCategory) return false

    setIsSubmitting(true)
    try {
      const result = await bulkRemoveCategoryFromAlbums(deletingCategory.category.id)
      toast.success(`Đã xóa danh mục khỏi ${result.removed} bộ ảnh!`)
      const newUsage = await checkCategoryUsage(deletingCategory.category.id)
      setDeletingCategory({ ...deletingCategory, usage: newUsage })
      return true
    } catch (error: any) {
      console.error('Error:', error)
      toast.error(getAdminErrorMessage(error, 'Không thể xóa hàng loạt'))
      return false
    } finally {
      setIsSubmitting(false)
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <p className="text-gray-500">Đang tải...</p>
      </div>
    )
  }

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-3xl font-bold text-gray-900">Quản lý danh mục</h1>
        <p className="mt-2 text-sm text-gray-600">Quản lý các danh mục bộ ảnh (Cưới, Cặp đôi, Gia đình...)</p>
      </div>

      {/* Search & Actions */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-xs md:max-w-sm">
          <Search className="absolute top-1/2 left-3 h-5 w-5 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            placeholder="Tìm kiếm danh mục..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            className="w-full rounded-lg border border-gray-300 py-2 pr-4 pl-10 focus:border-blue-500 focus:ring-2 focus:ring-blue-200 focus:outline-none"
          />
        </div>
        <button
          onClick={handleOpenCreateModal}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 sm:w-auto"
        >
          <Plus size={18} />
          Thêm danh mục
        </button>
      </div>

      {/* Categories Table */}
      <div className="rounded-lg bg-white shadow">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[840px] divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium tracking-wider text-gray-500 uppercase">Tên</th>
                <th className="px-6 py-3 text-left text-xs font-medium tracking-wider text-gray-500 uppercase">Slug</th>
                <th className="px-6 py-3 text-left text-xs font-medium tracking-wider text-gray-500 uppercase">
                  Danh mục cha
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium tracking-wider text-gray-500 uppercase">
                  Số bộ ảnh / Danh mục con
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium tracking-wider text-gray-500 uppercase">
                  Hiển thị / Thứ tự
                </th>
                <th className="px-6 py-3 text-right text-xs font-medium tracking-wider text-gray-500 uppercase">
                  Hành động
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 bg-white">
              {filteredCategories.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-6 py-12 text-center text-sm text-gray-500">
                    {searchQuery ? 'Không tìm thấy danh mục' : 'Chưa có danh mục nào'}
                  </td>
                </tr>
              ) : (
                filteredCategories.map(category => (
                  <tr key={category.id} className="hover:bg-gray-50">
                    <td className="px-6 py-4">
                      <div>
                        <div className="text-sm font-medium text-gray-900">{category.name}</div>
                        {category.description && <div className="text-xs text-gray-500">{category.description}</div>}
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <code className="rounded bg-gray-100 px-2 py-1 text-xs text-gray-700">{category.slug}</code>
                    </td>
                    <td className="px-6 py-4">
                      {category.parent ? (
                        <span className="inline-flex items-center rounded-full bg-purple-100 px-2.5 py-0.5 text-xs font-medium text-purple-800">
                          {category.parent.name}
                        </span>
                      ) : (
                        <span className="text-xs text-gray-400">—</span>
                      )}
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex gap-2">
                        <span className="inline-flex items-center rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-medium text-blue-800">
                          {category.albumCount} bộ ảnh
                        </span>
                        {category.childrenCount !== undefined && category.childrenCount > 0 && (
                          <span className="inline-flex items-center rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-medium text-green-800">
                            {category.childrenCount} danh mục con
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                            category.showInNavigation ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-100 text-gray-600'
                          }`}
                        >
                          {category.showInNavigation ? 'Hiện' : 'Ẩn'}
                        </span>
                        <span className="text-xs text-gray-500">#{category.navigationOrder}</span>
                      </div>
                    </td>
                    <td className="px-6 py-4 text-right">
                      <div className="flex justify-end gap-2">
                        <button
                          onClick={() => handleOpenEditModal(category)}
                          className="rounded p-1.5 text-gray-600 hover:bg-gray-100"
                          title="Chỉnh sửa"
                        >
                          <Edit2 size={16} />
                        </button>
                        <ContentTranslationButton
                          resource="categories"
                          id={category.id}
                          source={{ name: category.name, description: category.description }}
                          iconOnly
                        />
                        <button
                          onClick={() => handleDeleteClick(category)}
                          className="rounded p-1.5 text-red-600 hover:bg-red-50"
                          title="Xóa"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create/Edit Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg rounded-lg bg-white p-6 shadow-xl">
            <h2 className="text-xl font-semibold text-gray-900">
              {editingCategory ? 'Chỉnh sửa danh mục' : 'Thêm danh mục mới'}
            </h2>
            <form onSubmit={handleSubmit} className="mt-4 space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700">Tên danh mục *</label>
                <input
                  type="text"
                  required
                  value={formData.name}
                  onChange={e => handleNameChange(e.target.value)}
                  placeholder="VD: Cưới, Cặp đôi, Gia đình..."
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 focus:border-blue-500 focus:ring-2 focus:ring-blue-200 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700">Đường dẫn (slug) *</label>
                <input
                  type="text"
                  required
                  value={formData.slug}
                  onChange={e => setFormData({ ...formData, slug: e.target.value })}
                  placeholder="cuoi, cap-doi, gia-dinh..."
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 focus:border-blue-500 focus:ring-2 focus:ring-blue-200 focus:outline-none"
                />
                <p className="mt-1 text-xs text-gray-500">Tự động tạo từ tên, có thể chỉnh sửa</p>
              </div>
              <div>
                <SearchableCombobox
                  label="Danh mục cha"
                  options={categories
                    .filter(c => !editingCategory || c.id !== editingCategory.id)
                    .map(cat => ({ id: cat.id, name: cat.name, slug: cat.slug }))}
                  selected={
                    formData.parentId
                      ? categories
                          .map(cat => ({ id: cat.id, name: cat.name, slug: cat.slug }))
                          .find(cat => cat.id === formData.parentId) || null
                      : null
                  }
                  onChange={option => setFormData({ ...formData, parentId: option?.id || undefined })}
                  placeholder="Tìm kiếm danh mục cha..."
                />
                <p className="mt-1 text-xs text-gray-500">
                  Chọn danh mục cha nếu đây là danh mục con (VD: Cưới truyền thống thuộc Cưới). Bỏ trống nếu đây là danh
                  mục gốc.
                </p>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700">Mô tả</label>
                <textarea
                  value={formData.description}
                  onChange={e => setFormData({ ...formData, description: e.target.value })}
                  rows={3}
                  placeholder="Mô tả ngắn về danh mục..."
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 focus:border-blue-500 focus:ring-2 focus:ring-blue-200 focus:outline-none"
                />
              </div>
              <div className="grid gap-4 rounded-lg border border-gray-200 bg-gray-50 p-4 sm:grid-cols-[1fr_8rem] sm:items-end">
                <label className="flex cursor-pointer items-start gap-3">
                  <input
                    type="checkbox"
                    checked={formData.showInNavigation ?? false}
                    onChange={e => setFormData({ ...formData, showInNavigation: e.target.checked })}
                    className="mt-0.5 h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>
                    <span className="block text-sm font-medium text-gray-700">Hiện trên menu thư viện</span>
                    <span className="mt-1 block text-xs text-gray-500">
                      Danh mục chỉ thực sự xuất hiện khi có ít nhất một bộ ảnh đã xuất bản.
                    </span>
                  </span>
                </label>
                <label className="block text-sm font-medium text-gray-700">
                  Thứ tự
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={formData.navigationOrder ?? 0}
                    onChange={e => setFormData({ ...formData, navigationOrder: Number(e.target.value) })}
                    className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 focus:border-blue-500 focus:ring-2 focus:ring-blue-200 focus:outline-none"
                  />
                </label>
              </div>
              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {isSubmitting ? 'Đang lưu...' : editingCategory ? 'Cập nhật' : 'Tạo mới'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Modal */}
      {isDeleteModalOpen && deletingCategory && (
        <DeleteConfirmModal
          isOpen={isDeleteModalOpen}
          onClose={() => {
            setIsDeleteModalOpen(false)
            setDeletingCategory(null)
          }}
          onConfirm={handleConfirmDelete}
          onBulkRemove={deletingCategory.usage.isUsed ? handleBulkRemove : undefined}
          title="Xóa danh mục"
          itemName={deletingCategory.category.name}
          itemType="category"
          isUsed={deletingCategory.usage.isUsed}
          albumCount={deletingCategory.usage.albumCount}
          albums={deletingCategory.usage.albums}
          isLoading={isSubmitting}
        />
      )}
    </div>
  )
}
