import OrderStockBrowser from './OrderStockBrowser.jsx'

const emptyStock = { warehouses: [], products: [], balances: [] }

export function WashStockPicker({ inventory, ...props }) {
  return <OrderStockBrowser {...props} inventory={inventory ?? emptyStock} enterprise="wash" />
}

export default WashStockPicker
