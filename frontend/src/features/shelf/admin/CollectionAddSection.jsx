import AddSection from '../../../components/intake/AddSection.jsx'
import ItemForm from '../../../components/ItemForm.jsx'
import MetadataPicker from '../../../components/MetadataPicker.jsx'
import WrapUpSheet from '../../../components/WrapUpSheet.jsx'
import { FULL_ADD_FORM } from '../../../components/adminFormClasses.js'
import { adminCopy } from '../../../content/adminCopy.js'

/**
 * The add form's section: the Wrap up sheet, the full form behind its
 * disclosure, and the list below it (children), which takes focus after a
 * delete.
 */
export default function CollectionAddSection({
  wrap,
  setWrap,
  wrapDone,
  fullFormRef,
  fullOpen,
  setFullOpen,
  form,
  setForm,
  applyCandidate,
  addItem,
  saving,
  clearLink,
  listRef,
  children,
}) {
  return (
    <AddSection area="shelf">
      <WrapUpSheet
        subject={wrap}
        onClose={() => setWrap(null)}
        onDone={wrapDone}
      />

      <details
        className={`full-add-form ${FULL_ADD_FORM}`}
        ref={fullFormRef}
        open={fullOpen}
        onToggle={(event) => setFullOpen(event.currentTarget.open)}
      >
        <summary>{adminCopy.collection.addWithFullForm}</summary>

        <MetadataPicker type={form.type} onSelect={applyCandidate} />

        <ItemForm
          value={form}
          onChange={setForm}
          onSubmit={addItem}
          busy={saving}
          linkedSource={form.external_source}
          onClearLink={clearLink}
        />
      </details>

      <div
        className="collection-list focus:outline-none"
        ref={listRef}
        tabIndex={-1}
      >
        {children}
      </div>
    </AddSection>
  )
}
