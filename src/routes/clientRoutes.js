const express = require('express')
const clientController = require('../controllers/clientController')
const { validate } = require('../middleware/validate')
const {
  createClientSchema,
  updateClientSchema,
  listClientsSchema,
  idParamSchema,
} = require('../validators/clientValidators')
const { authenticate, authorize, STAFF_ROLES } = require('../middleware/auth')

const router = express.Router()

router.use(authenticate, authorize(...STAFF_ROLES))

router.get('/duplicates', clientController.checkDuplicates)
router.get('/', validate(listClientsSchema), clientController.listClients)
router.get('/:id', validate(idParamSchema), clientController.getClient)
router.post('/', validate(createClientSchema), clientController.createClient)
router.patch('/:id', validate(updateClientSchema), clientController.updateClient)

module.exports = router
