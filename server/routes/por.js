const express = require('express');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { getWorkOrders, getWorkOrderById } = require('../services/por');
const sheets = require('../services/sheets');

const router = express.Router();
router.use(authMiddleware);

router.get('/workorders', async (req, res) => {
  try {
    const status = req.query.status === 'all' ? 'all' : 'open';
    console.log('[POR] Fetching work orders, status filter:', status);
    const data = await getWorkOrders({ status });
    res.set('Cache-Control', 'no-store');
    res.json(data);
  } catch (err) {
    console.error('[POR] Fetch error:', err.message);
    res.status(502).json({ error: 'POR API unavailable', detail: err.message });
  }
});

router.get('/workorders/:id', async (req, res) => {
  try {
    const wo = await getWorkOrderById(req.params.id);
    if (!wo) return res.status(404).json({ error: 'Work order not found' });
    res.json(wo);
  } catch (err) {
    console.error('[POR] Lookup error:', err.message);
    res.status(502).json({ error: 'POR API unavailable', detail: err.message });
  }
});

router.post('/link', requireRole('Manager'), async (req, res) => {
  try {
    const { srId, workOrderNumber } = req.body || {};
    if (!srId || !workOrderNumber) {
      return res.status(400).json({ error: 'srId and workOrderNumber are required' });
    }

    const wo = await getWorkOrderById(workOrderNumber);
    if (!wo) return res.status(404).json({ error: 'Work order not found' });

    const sr = await sheets.getServiceRequestById(srId);
    if (!sr) return res.status(404).json({ error: 'Service request not found' });

    console.log('[POR] Linking:', workOrderNumber, 'to SR:', srId);
    await sheets.updateServiceRequestField(srId, 'POR_Work_Order', String(workOrderNumber));

    res.json({ success: true, workOrder: wo });
  } catch (err) {
    console.error('[POR] Link error:', err.message);
    res.status(500).json({ error: 'Failed to link work order', detail: err.message });
  }
});

router.delete('/link/:srId', requireRole('Manager'), async (req, res) => {
  try {
    const sr = await sheets.getServiceRequestById(req.params.srId);
    if (!sr) return res.status(404).json({ error: 'Service request not found' });
    console.log('[POR] Unlinking SR:', req.params.srId);
    await sheets.updateServiceRequestFields(req.params.srId, { POR_Work_Order: '', POR_Rent_Contract: '' });
    res.json({ success: true });
  } catch (err) {
    console.error('[POR] Unlink error:', err.message);
    res.status(500).json({ error: 'Failed to unlink work order' });
  }
});

// POR service calls -> service requests (12/4/2026), Manager only.
// GET  /api/por/service-calls          last run + settings
// POST /api/por/service-calls/preview  list what would be created (creates nothing)
// POST /api/por/service-calls/run      run now in the current mode
const serviceCalls = require('../services/porServiceCalls');
router.get('/service-calls', requireRole('Manager'), (req, res) => res.json(serviceCalls.status()));
router.post('/service-calls/preview', requireRole('Manager'), async (req, res) => {
  res.json(await serviceCalls.run({ forceMode: 'preview' }));
});
router.post('/service-calls/run', requireRole('Manager'), async (req, res) => {
  res.json(await serviceCalls.run());
});

// Open a POR service call from a request (12/4/2026, the dashboard button).
router.post('/service-calls/open/:srId', requireRole('Manager'), async (req, res) => {
  try {
    const r = await require('../services/porOpenServiceCall').openServiceCall(req.params.srId, (req.user && req.user.name) || 'Office');
    if (!r.ok) return res.status(r.status || 500).json({ error: r.error });
    res.json(r);
  } catch (err) {
    console.error('[open-service-call] error:', err.message);
    res.status(500).json({ error: "Couldn't open the service call right now." });
  }
});

module.exports = router;
