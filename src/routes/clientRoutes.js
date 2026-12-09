const express = require('express')
const clientController = require('../controllers/clientController')
const { validate } = require('../middleware/validate')
const {
  createClientSchema,
  updateClientSchema,
  listClientsSchema,
  idParamSchema,
} = require('../validators/clientValidators')
const { authenticate, authorize, STAFF_ROLES, ADMIN_ROLES } = require('../middleware/auth')

const router = express.Router()

router.use(authenticate, authorize(...STAFF_ROLES))

router.get('/duplicates', clientController.checkDuplicates)
router.get('/', validate(listClientsSchema), clientController.listClients)
router.get('/:id', validate(idParamSchema), clientController.getClient)
router.post('/', validate(createClientSchema), clientController.createClient)
router.patch('/:id', validate(updateClientSchema), clientController.updateClient)
router.delete('/:id', authorize(...ADMIN_ROLES), validate(idParamSchema), clientController.deleteClient)

module.exports = router
