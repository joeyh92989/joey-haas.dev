import { useEffect, useId, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useLocation, useNavigate, useParams } from 'react-router'
import { volume as COPY } from '../../../content/adminVolume.js'
import { apiFetch } from '../../../lib/api.js'
import { refreshItems } from '../../../lib/refreshItems.js'
import {
  adminVolumePath,
  collectBody,
  deleteVolume,
  earlierMarks,
  factsPayload,
  getVolume,
  listVolumes,
  markVolume,
  moveVolume,
  parseContents,
  replaceBody,
  replaceVolume,
  toFacts,
  undoMarks,
} from '../../../lib/volumeEdits.js'

/** The comics on the shelf, for the link and move choosers. */
function useComicTitles(enabled) {
  const [titles, setTitles] = useState({ status: 'loading', list: [] })
  useEffect(() => {
    if (!enabled) return undefined
    let cancelled = false
    apiFetch('/api/items?type=comic')
      .then((response) => (response.ok ? response.json() : Promise.reject()))
      .then((list) => {
        if (!cancelled) setTitles({ status: 'ready', list })
      })
      .catch(() => {
        if (!cancelled) setTitles({ status: 'error', list: [] })
      })
    return () => {
      cancelled = true
    }
  }, [enabled])
  return titles
}

/**
 * Everything the admin Book page keeps: the book and its facts form, the
 * load and retry, the comic titles for the choosers, and the writes (marks,
 * facts, contents, move, delete, relink). Returns what the render needs.
 */
export function useAdminComicVolume() {
  const { id, slug } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  // Captured while mounted, so a write that ends after unmount still counts.
  const queryClient = useQueryClient()
  const ids = useId()
  const [load, setLoad] = useState('loading')
  const [tries, setTries] = useState(0)
  const [volume, setVolume] = useState(null)
  const [facts, setFacts] = useState(null)
  const [factsError, setFactsError] = useState(null)
  const [factsSaved, setFactsSaved] = useState(false)
  const [savingFacts, setSavingFacts] = useState(false)
  const [busy, setBusy] = useState(false)
  const [line, setLine] = useState(
    location.state?.note ? { area: 'move', text: location.state.note } : null,
  )
  const [error, setError] = useState(null)
  const [target, setTarget] = useState('')
  const loaded = useRef(null)
  const titles = useComicTitles(load === 'ready')

  useEffect(() => {
    // A move already holds the book on its new address.
    if (loaded.current === `${id}/${slug}`) return undefined
    let cancelled = false
    ;(async () => {
      try {
        const book = (await listVolumes(id)).find((row) => row.slug === slug)
        if (!book) return { state: 'missing' }
        return { state: 'ready', volume: await getVolume(book.id) }
      } catch (failure) {
        return { state: failure?.status === 401 ? 'unauthorized' : 'error' }
      }
    })().then((result) => {
      if (cancelled) return
      loaded.current = `${id}/${slug}`
      if (result.volume) {
        setVolume(result.volume)
        setFacts(toFacts(result.volume))
      }
      setLoad(result.state)
    })
    return () => {
      cancelled = true
    }
  }, [id, slug, tries])

  function retry() {
    loaded.current = null
    setLoad('loading')
    setTries((count) => count + 1)
  }

  const set = (field) => (event) => {
    setFactsSaved(false)
    setFacts((current) => ({ ...current, [field]: event.target.value }))
  }

  /** The book again, after a write that may or may not have landed. */
  async function reread() {
    try {
      setVolume(await getVolume(volume.id))
    } catch {
      // Gone or unreachable: the page keeps what it has.
    }
  }

  /** Runs one write: busy while it is out, the API's words on a refusal. */
  async function write(area, run) {
    setBusy(true)
    setError(null)
    try {
      const result = await run()
      // A book's marks and contents move what the shelf shows of its title.
      await refreshItems(queryClient)
      return result
    } catch (failure) {
      setError({ area, text: failure.message || COPY.status.failed })
      // The reply may have been lost after the write: read the truth.
      // A refusal (it has a status) changed nothing; a lost reply may have.
      if (!failure?.status) {
        await refreshItems(queryClient)
        await reread()
      }
      return failure
    } finally {
      setBusy(false)
    }
  }

  /**
   * Owned or Read, saved at once. The line offers Undo, and "Read earlier"
   * when a Read press that turned read on saved a date (an Owned press keeps
   * the book's date, so there is none to take back).
   */
  function toggle(field, what) {
    const was = volume[field]
    const apply = (value) =>
      setVolume((current) => ({ ...current, [field]: value }))
    return write('shelf', async () => {
      const result = await markVolume(volume.id, { [field]: !was })
      apply(!was)
      const line = {
        area: 'shelf',
        text: COPY.status.marked(volume.label, what, !was),
        undo: () =>
          write('shelf', async () => {
            await markVolume(volume.id, undoMarks(field, was, result))
            apply(was)
            setLine(null)
          }),
      }
      const { dated } = result
      setLine(
        field === 'read' && !was && (dated?.book || dated?.issues.length)
          ? {
              ...line,
              earlier: () =>
                write('shelf', async () => {
                  await markVolume(volume.id, earlierMarks(field, !was, dated))
                  // The button goes with the dates: focus moves to Undo.
                  setLine({ ...line, focusUndo: true })
                }),
            }
          : line,
      )
    })
  }

  async function saveFacts(event) {
    event.preventDefault()
    setFactsError(null)
    setFactsSaved(false)
    const before = JSON.stringify(factsPayload(toFacts(volume)))
    if (before === JSON.stringify(factsPayload(facts))) {
      setFactsError({ message: COPY.facts.nothing, fields: {} })
      return
    }
    setSavingFacts(true)
    try {
      const body = replaceBody(volume, volume.collects.map(collectBody), facts)
      const next = await replaceVolume(volume.id, body)
      setVolume(next)
      setFacts(toFacts(next))
      setFactsSaved(true)
      await refreshItems(queryClient)
    } catch (failure) {
      setFactsError(failure)
      // The reply may have been lost after the write: read the truth.
      // A refusal (it has a status) changed nothing; a lost reply may have.
      if (!failure?.status) await refreshItems(queryClient)
    } finally {
      setSavingFacts(false)
    }
  }

  /** The contents list, written whole; `undo` is the list that puts it back. */
  async function saveCollects(list, text, undoList) {
    const failure = await write('collects', async () => {
      const next = await replaceVolume(volume.id, replaceBody(volume, list))
      setVolume(next)
      setLine({
        area: 'collects',
        text,
        undo: undoList
          ? () =>
              write('collects', async () => {
                setVolume(
                  await replaceVolume(volume.id, replaceBody(next, undoList)),
                )
                setLine(null)
              })
          : undefined,
      })
      return null
    })
    return failure instanceof Error ? failure : null
  }

  /** Reads the contents from the description and the pasted note. The server
   * replaces only entries it read before; the page just shows what it kept. */
  function readContents(note) {
    return write('collects', async () => {
      const result = await parseContents(volume.id, note)
      setVolume((current) => ({
        ...current,
        collects: result.collects,
      }))
      const removed = result.entries_removed ?? 0
      const words = COPY.collects.read
      setLine({
        area: 'collects',
        text:
          result.entries_added > 0
            ? words.added(
                result.entries_added,
                result.entries_replaced + removed,
                result.used_model,
              )
            : removed > 0
              ? words.removed(removed)
              : (words.reasons[result.reason] ?? words.nothingNew),
      })
      return null
    })
  }

  function moveTo(event) {
    event.preventDefault()
    return write('move', async () => {
      const result = await moveVolume(volume.id, target)
      const note = result.slug_kept
        ? COPY.move.kept(result.volume.slug)
        : COPY.move.renamed(result.previous_slug, result.volume.slug)
      loaded.current = `${result.volume.item_id}/${result.volume.slug}`
      setVolume(result.volume)
      setFacts(toFacts(result.volume))
      setTarget('')
      setLine({ area: 'move', text: note })
      navigate(adminVolumePath(result.volume.item_id, result.volume.slug), {
        replace: true,
        state: { note },
      })
    })
  }

  async function remove() {
    const failure = await write('delete', () => deleteVolume(volume.id))
    if (failure instanceof Error) return
    navigate(`/admin/shelf/comics/${encodeURIComponent(volume.item_id)}`)
  }

  async function onLinked(linked) {
    setVolume((current) => ({
      ...current,
      ...linked,
      id: current.id,
    }))
    setFacts((current) => ({
      ...current,
      description: linked.description ?? '',
    }))
    await refreshItems(queryClient)
  }

  return {
    id,
    ids,
    load,
    retry,
    volume,
    facts,
    factsError,
    factsSaved,
    savingFacts,
    busy,
    line,
    error,
    target,
    setTarget,
    titles,
    set,
    toggle,
    saveFacts,
    saveCollects,
    readContents,
    moveTo,
    remove,
    onLinked,
  }
}
