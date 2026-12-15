/**
 * The editor for a worn day, opened by History's Edit and "Add a missed
 * day". Task 4 of #834 fills it; until then it draws nothing, so the page
 * can already pass it everything it will need.
 *
 * @param {object} props
 * @param {boolean} props.open Whether the sheet is showing.
 * @param {string|null} props.day The day being edited, 'YYYY-MM-DD'; null
 *   when adding (the sheet offers the unrecorded days).
 * @param {object|null} props.initial The worn day as History lists it
 *   (`{day, occasion, bike, source, garments}`) when editing, else null.
 * @param {() => void} props.onClose Closes the sheet without saving.
 * @param {(result: {day: string, text?: string}) => void} props.onSaved Called
 *   after a save or an undo, so the page reloads and says what happened.
 */
// eslint-disable-next-line no-unused-vars
export default function HistoryEditorSheet(props) {
  return null
}
