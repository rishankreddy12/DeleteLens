CREATE TABLE customers (
    id INT PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    email VARCHAR(150) NOT NULL
);

CREATE TABLE orders (
    id INT PRIMARY KEY,
    customer_id INT NOT NULL,
    total DECIMAL(10,2),
    FOREIGN KEY (customer_id)
        REFERENCES customers(id) ON DELETE CASCADE
);

CREATE TABLE order_items (
    id INT PRIMARY KEY,
    order_id INT NOT NULL,
    product VARCHAR(100),
    FOREIGN KEY (order_id)
        REFERENCES orders(id) ON DELETE CASCADE
);

CREATE TABLE payments (
    id INT PRIMARY KEY,
    order_id INT NOT NULL,
    amount DECIMAL(10,2),
    FOREIGN KEY (order_id)
        REFERENCES orders(id) ON DELETE CASCADE
);

CREATE TABLE addresses (
    id INT PRIMARY KEY,
    customer_id INT NOT NULL,
    city VARCHAR(100),
    FOREIGN KEY (customer_id)
        REFERENCES customers(id) ON DELETE CASCADE
);

CREATE TABLE support_tickets (
    id INT PRIMARY KEY,
    customer_id INT,
    message TEXT,
    FOREIGN KEY (customer_id)
        REFERENCES customers(id) ON DELETE SET NULL
);

INSERT INTO customers VALUES
(101, 'Rahul', 'rahul@example.com'),
(102, 'Anjali', 'anjali@example.com'),
(103, 'Vikram', 'vikram@example.com');

INSERT INTO orders VALUES
(201, 101, 2500),
(202, 101, 1500),
(203, 102, 3000),
(204, 103, 1000);

INSERT INTO order_items VALUES
(301, 201, 'Keyboard'),
(302, 201, 'Mouse'),
(303, 202, 'Headphones'),
(304, 203, 'Monitor'),
(305, 204, 'Charger');

INSERT INTO payments VALUES
(401, 201, 2500),
(402, 202, 1500),
(403, 203, 3000),
(404, 204, 1000);

INSERT INTO addresses VALUES
(501, 101, 'Hyderabad'),
(502, 102, 'Delhi'),
(503, 103, 'Mumbai');

INSERT INTO support_tickets VALUES
(601, 101, 'Delivery delayed'),
(602, 101, 'Refund requested'),
(603, 102, 'Payment issue');

