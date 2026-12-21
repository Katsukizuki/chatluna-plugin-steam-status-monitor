import type { Card } from '../../core/src/state'
import type { Art } from './art/svg'
import { session, presence } from './art/sessions'
import { rank, list } from './art/players'
import { achievement, blacklist } from './art/achievements'
import { batch, detail } from './art/store'

export { wrap, type Art } from './art/svg'

export function layout(card: Card, art: Art) {
  switch (card.kind) {
    case 'start': case 'end': return session(card, art)
    case 'online': case 'offline': return presence(card, art)
    case 'list': return list(card, art)
    case 'rank': return rank(card, art)
    case 'achievement': return achievement(card, art)
    case 'blacklist': return blacklist(card, art)
    case 'store': case 'price': return detail(card, art)
    case 'avatar': throw Error('pass through the Steam avatar without rendering')
    default: return card.compact || card.games.length > 1 ? batch(card, art) : detail(card, art)
  }
}
