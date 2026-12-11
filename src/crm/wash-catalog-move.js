function placement(setup, kind) {
  return kind === 'folder'
    ? { records: setup.folders, container: 'parentId' }
    : { records: setup.services, container: 'folderId' }
}

export function catalogDestinations(setup, source) {
  if (source.kind === 'service') return setup.folders
  if (setup.folders.some(({ parentId }) => parentId === source.id)) return []
  return setup.folders.filter(({ id, parentId }) => id !== source.id && !parentId)
}

export function catalogNeighbors(setup, source, destination) {
  const { records, container } = placement(setup, source.kind)
  return records.filter(({ id, [container]: parent }) => id !== source.id && (parent ?? null) === destination)
}

export function catalogCurrentPosition(setup, source) {
  const { records, container } = placement(setup, source.kind)
  const record = records.find(({ id }) => id === source.id)
  if (!record) return { destination: null, beforeId: null }
  const destination = record[container] ?? null
  const siblings = records.filter(({ [container]: parent }) => (parent ?? null) === destination)
  return { destination, beforeId: siblings[siblings.indexOf(record) + 1]?.id ?? null }
}

export function catalogMove(setup, source, destination, beforeId) {
  if (destination && !catalogDestinations(setup, source).some(({ id }) => id === destination)) return null
  if (beforeId && !catalogNeighbors(setup, source, destination).some(({ id }) => id === beforeId)) return null
  const current = catalogCurrentPosition(setup, source)
  if (current.destination === destination && current.beforeId === beforeId) return null
  const { container } = placement(setup, source.kind)
  return { action: source.kind + '-move', id: source.id, [container]: destination, beforeId }
}

export function catalogDrop(setup, source, target, ratio) {
  if (source.kind === target.kind && source.id === target.id) return null
  let destination = null
  let beforeId = null
  let edge = 'inside'
  if (target.kind !== 'root') {
    if (source.kind === 'service' && target.kind === 'folder') {
      destination = target.id
    } else {
      if (source.kind !== target.kind) return null
      const { records, container } = placement(setup, source.kind)
      const record = records.find(({ id }) => id === target.id)
      if (!record) return null
      if (target.kind === 'folder' && !record.parentId && ratio > .28 && ratio < .72
        && catalogDestinations(setup, source).some(({ id }) => id === target.id)) {
        destination = target.id
      } else {
        destination = record[container] ?? null
        edge = ratio < .5 ? 'before' : 'after'
        const siblings = catalogNeighbors(setup, source, destination)
        const position = siblings.findIndex(({ id }) => id === target.id)
        beforeId = siblings[position + (edge === 'after' ? 1 : 0)]?.id ?? null
      }
    }
  }
  const change = catalogMove(setup, source, destination, beforeId)
  return change ? { ...target, edge, change } : null
}
