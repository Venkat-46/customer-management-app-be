const express = require('express');
const {open} = require('sqlite')
const sqlite3 = require('sqlite3')
const path = require('path')
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json()); 



const databasePath = path.join(__dirname, 'customer-management.db')
let db=null;

const initializeDbAndServer = async () => {
  try {
    db = await open({
      filename: databasePath,
      driver: sqlite3.Database,
    })

    app.listen(5000, () =>
      console.log('Server Running at http://localhost:5000/'),
    )

  } catch (error) {
    console.log(`DB Error: ${error.message}`)
    process.exit(1)
  }
}

initializeDbAndServer()



// Get all customers with search, sort, and pagination
app.get('/customers', async (req, res) => {
  try {
    let { search, sortBy, sortOrder, page, limit } = req.query;

    // Default values
    page = parseInt(page) || 1;
    limit = parseInt(limit) || 10;
    const offset = (page - 1) * limit;
    sortBy = sortBy || "id";
    sortOrder = sortOrder && sortOrder.toUpperCase() === "DESC" ? "DESC" : "ASC";

    // Build query
    let whereClause = "";
    let params = [];

    if (search) {
      whereClause = `WHERE first_name LIKE ? OR last_name LIKE ? OR phone_number LIKE ?`;
      const likeSearch = `%${search}%`;
      params.push(likeSearch, likeSearch, likeSearch);
    }

    // Count total records for pagination
    const countQuery = `SELECT COUNT(*) as total FROM customers ${whereClause}`;
    const totalResult = await db.get(countQuery, params);
    const totalRecords = totalResult.total;
    const totalPages = Math.ceil(totalRecords / limit);

    // Fetch paginated, sorted results
    const query = `
      SELECT * from customers
      ${whereClause}
      ORDER BY ${sortBy} ${sortOrder}
      LIMIT ? OFFSET ?
    `;
    params.push(limit, offset);

    const customers = await db.all(query, params);

    res.status(200).json({
      message: "success",
      page,
      limit,
      totalRecords,
      totalPages,
      data: customers
    });

  } catch (error) {
    console.error("Error fetching customers:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});



// Get a single customer by ID with their addresses
app.get('/customers/:id', async (req, res) => {
  try {
    const { id } = req.params;

    // Fetch customer details
    const customerQuery = `SELECT * FROM customers WHERE id = ?`;
    const customer = await db.get(customerQuery, [id]);

    if (!customer) {
      return res.status(404).json({ error: "Customer not found" });
    }

    // Fetch all addresses for this customer
    const addressesQuery = `SELECT * FROM addresses WHERE customer_id = ?`;
    const addresses = await db.all(addressesQuery, [id]);

    res.status(200).json({
      message: "success",
      data : {
        ...customer,
        addresses: addresses
      }
    });

  } catch (error) {
    console.error("Error fetching customer details:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});




// Create a new customer with address api

app.post('/customers', async (req, res) => {
  try {
    const { first_name, last_name, phone_number, address_details, city, state, pin_code } = req.body;

    // Basic validation
    if (!first_name || !last_name || !phone_number || !address_details || !city || !state || !pin_code) {
      return res.status(400).json({ error: "All fields are required." });
    }

    // Insert into customers table
    const customerQuery = `
      INSERT INTO customers (first_name, last_name, phone_number)
      VALUES (?, ?, ?)
    `;
    const customerResult = await db.run(customerQuery, [first_name, last_name, phone_number]);
    const customerId = customerResult.lastID;

    // Insert into addresses table
    const addressQuery = `
      INSERT INTO addresses (customer_id, address_details, city, state, pin_code)
      VALUES (?, ?, ?, ?, ?)
    `;
    await db.run(addressQuery, [customerId, address_details, city, state, pin_code]);

    res.status(201).json({
      message: "Customer created successfully",
      customerId,
    });

  } catch (error) {
    console.error("Error creating customer:", error);

    if (error.message.includes("UNIQUE constraint failed: customers.phone_number")) {
      return res.status(400).json({ error: "Phone number must be unique." });
    }

    res.status(500).json({ error: "Internal server error" });
  }
});



// Update a customer's information
app.put('/customers/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { first_name, last_name, phone_number } = req.body;

    // Check if customer exists
    const existingCustomer = await db.get(`SELECT * FROM customers WHERE id = ?`, [id]);
    if (!existingCustomer) {
      return res.status(404).json({ error: "Customer not found" });
    }

    // Update query (only update fields provided)
    const updateQuery = `
      UPDATE customers
      SET 
        first_name = COALESCE(?, first_name),
        last_name = COALESCE(?, last_name),
        phone_number = COALESCE(?, phone_number)
      WHERE id = ?
    `;

    await db.run(updateQuery, [first_name, last_name, phone_number, id]);

    // Fetch updated record
    const updatedCustomer = await db.get(`SELECT * FROM customers WHERE id = ?`, [id]);

    res.status(200).json({
      message: "Customer updated successfully",
      customer: updatedCustomer
    });

  } catch (error) {
    console.error("Error updating customer:", error);

    if (error.message.includes("UNIQUE constraint failed: customers.phone_number")) {
      return res.status(400).json({ error: "Phone number must be unique." });
    }

    res.status(500).json({ error: "Internal server error" });
  }
});



// Delete a customer and their addresses
app.delete('/customers/:id', async (req, res) => {
  try {
    const { id } = req.params;

    // Check if customer exists
    const existingCustomer = await db.get(`SELECT * FROM customers WHERE id = ?`, [id]);
    if (!existingCustomer) {
      return res.status(404).json({ error: "Customer not found" });
    }

    // Delete addresses first (FK cleanup)
    await db.run(`DELETE FROM addresses WHERE customer_id = ?`, [id]);

    // Delete customer
    await db.run(`DELETE FROM customers WHERE id = ?`, [id]);

    res.status(200).json({ message: "Customer and related addresses deleted successfully" });

  } catch (error) {
    console.error("Error deleting customer:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});





// Add a new address for a specific customer
app.post('/customers/:id/addresses', async (req, res) => {
  try {
    const { id } = req.params;
    const { address_details, city, state, pin_code } = req.body;

    // Validation
    if (!address_details || !city || !state || !pin_code) {
      return res.status(400).json({ error: "All address fields are required." });
    }

    // Check if customer exists
    const customer = await db.get(`SELECT * FROM customers WHERE id = ?`, [id]);
    if (!customer) {
      return res.status(404).json({ error: "Customer not found" });
    }

    // Insert new address
    const query = `
      INSERT INTO addresses (customer_id, address_details, city, state, pin_code)
      VALUES (?, ?, ?, ?, ?)
    `;
    const result = await db.run(query, [id, address_details, city, state, pin_code]);


    res.status(201).json({
      message: "Address added successfully",
    });

  } catch (error) {
    console.error("Error adding address:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});





// Get all addresses for a specific customer
app.get('/customers/:id/addresses', async (req, res) => {
  try {
    const { id } = req.params;

    // Check if customer exists
    const customer = await db.get(`SELECT * FROM customers WHERE id = ?`, [id]);
    if (!customer) {
      return res.status(404).json({ error: "Customer not found" });
    }

    // Fetch all addresses linked to this customer
    const addresses = await db.all(`SELECT * FROM addresses WHERE customer_id = ?`, [id]);

    res.status(200).json({
      message: "success",
      customerId: id,
      totalAddresses: addresses.length,
      addresses
    });

  } catch (error) {
    console.error("Error fetching addresses:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});




// Update a specific address
app.put('/addresses/:addressId', async (req, res) => {
  try {
    const { addressId } = req.params;
    const { address_details, city, state, pin_code } = req.body;

    // Check if address exists
    const existingAddress = await db.get(`SELECT * FROM addresses WHERE id = ?`, [addressId]);
    if (!existingAddress) {
      return res.status(404).json({ error: "Address not found" });
    }

    // Update query (only update fields provided)
    const updateQuery = `
      UPDATE addresses
      SET 
        address_details = COALESCE(?, address_details),
        city = COALESCE(?, city),
        state = COALESCE(?, state),
        pin_code = COALESCE(?, pin_code)
      WHERE id = ?
    `;

    await db.run(updateQuery, [address_details, city, state, pin_code, addressId]);

  
    res.status(200).json({
      message: "Address updated successfully",
    });

  } catch (error) {
    console.error("Error updating address:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});





// Delete a specific address
app.delete('/addresses/:addressId', async (req, res) => {
  try {
    const { addressId } = req.params;

    // Check if address exists
    const existingAddress = await db.get(`SELECT * FROM addresses WHERE id = ?`, [addressId]);
    if (!existingAddress) {
      return res.status(404).json({ error: "Address not found" });
    }

    // Delete the address
    await db.run(`DELETE FROM addresses WHERE id = ?`, [addressId]);

    res.status(200).json({
      message: "Address deleted successfully",
      deletedAddressId: addressId
    });

  } catch (error) {
    console.error("Error deleting address:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Get a specific address by ID
app.get('/addresses/:addressId', async (req, res) => {
  try {
    const { addressId } = req.params;

    const address = await db.get(`SELECT * FROM addresses WHERE id = ?`, [addressId]);

    if (!address) {
      return res.status(404).json({ error: "Address not found" });
    }

    res.status(200).json({ address });
  } catch (error) {
    console.error("Error fetching address:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});




module.exports = app;

