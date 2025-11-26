/**
 * PriorityQueue - Min-heap based priority queue for tile scheduling
 * 
 * Operations:
 * - enqueue: O(log n)
 * - dequeue: O(log n)
 * - peek: O(1)
 * - updatePriority: O(log n)
 * - remove: O(log n)
 * 
 * Lower priority values = higher priority (processed first)
 */

export class PriorityQueue {
    constructor() {
        this.heap = [];           // Array of { item, priority }
        this.indexMap = new Map(); // itemId -> heap index (for O(log n) updates)
        this.getItemId = null;     // Function to extract ID from item
    }

    /**
     * Set the function used to extract item IDs
     * @param {Function} fn - Function that takes an item and returns its ID
     */
    setItemIdExtractor(fn) {
        this.getItemId = fn;
    }

    /**
     * Get the ID of an item
     * @private
     */
    _getId(item) {
        if (this.getItemId) {
            return this.getItemId(item);
        }
        return item.id || item.key || JSON.stringify(item);
    }

    /**
     * Add an item to the queue
     * @param {*} item - The item to add
     * @param {number} priority - Priority value (lower = higher priority)
     * @returns {boolean} True if added, false if already exists
     */
    enqueue(item, priority) {
        const id = this._getId(item);
        
        // Don't add duplicates
        if (this.indexMap.has(id)) {
            return false;
        }
        
        const node = { item, priority, id };
        this.heap.push(node);
        const index = this.heap.length - 1;
        this.indexMap.set(id, index);
        
        this._bubbleUp(index);
        return true;
    }

    /**
     * Remove and return the highest priority item
     * @returns {*|null} The item, or null if queue is empty
     */
    dequeue() {
        if (this.heap.length === 0) {
            return null;
        }
        
        const top = this.heap[0];
        this.indexMap.delete(top.id);
        
        if (this.heap.length === 1) {
            this.heap.pop();
            return top.item;
        }
        
        // Move last element to top and bubble down
        const last = this.heap.pop();
        this.heap[0] = last;
        this.indexMap.set(last.id, 0);
        
        this._bubbleDown(0);
        
        return top.item;
    }

    /**
     * Look at the highest priority item without removing it
     * @returns {*|null} The item, or null if queue is empty
     */
    peek() {
        return this.heap[0]?.item ?? null;
    }

    /**
     * Get the priority of the highest priority item
     * @returns {number|null}
     */
    peekPriority() {
        return this.heap[0]?.priority ?? null;
    }

    /**
     * Update the priority of an existing item
     * @param {string} itemId - The item's ID
     * @param {number} newPriority - The new priority
     * @returns {boolean} True if item was found and updated
     */
    updatePriority(itemId, newPriority) {
        const index = this.indexMap.get(itemId);
        if (index === undefined) {
            return false;
        }
        
        const oldPriority = this.heap[index].priority;
        this.heap[index].priority = newPriority;
        
        if (newPriority < oldPriority) {
            this._bubbleUp(index);
        } else {
            this._bubbleDown(index);
        }
        
        return true;
    }

    /**
     * Remove an item by ID
     * @param {string} itemId - The item's ID
     * @returns {*|null} The removed item, or null if not found
     */
    remove(itemId) {
        const index = this.indexMap.get(itemId);
        if (index === undefined) {
            return null;
        }
        
        const removed = this.heap[index].item;
        this.indexMap.delete(itemId);
        
        if (index === this.heap.length - 1) {
            this.heap.pop();
            return removed;
        }
        
        // Move last element to this position
        const last = this.heap.pop();
        this.heap[index] = last;
        this.indexMap.set(last.id, index);
        
        // Restore heap property
        this._bubbleUp(index);
        this._bubbleDown(index);
        
        return removed;
    }

    /**
     * Check if an item exists in the queue
     * @param {string} itemId
     * @returns {boolean}
     */
    has(itemId) {
        return this.indexMap.has(itemId);
    }

    /**
     * Get an item by ID without removing it
     * @param {string} itemId
     * @returns {*|null}
     */
    get(itemId) {
        const index = this.indexMap.get(itemId);
        if (index === undefined) {
            return null;
        }
        return this.heap[index].item;
    }

    /**
     * Get the priority of an item
     * @param {string} itemId
     * @returns {number|null}
     */
    getPriority(itemId) {
        const index = this.indexMap.get(itemId);
        if (index === undefined) {
            return null;
        }
        return this.heap[index].priority;
    }

    /**
     * Update priorities for all items using a callback
     * @param {Function} fn - Function(item) => newPriority
     */
    updateAllPriorities(fn) {
        // Update all priorities
        for (let i = 0; i < this.heap.length; i++) {
            this.heap[i].priority = fn(this.heap[i].item);
        }
        
        // Rebuild heap (O(n) instead of O(n log n))
        this._heapify();
    }

    /**
     * Remove all items matching a predicate
     * @param {Function} predicate - Function(item) => boolean
     * @returns {Array} Removed items
     */
    removeWhere(predicate) {
        const removed = [];
        const remaining = [];
        
        for (const node of this.heap) {
            if (predicate(node.item)) {
                removed.push(node.item);
                this.indexMap.delete(node.id);
            } else {
                remaining.push(node);
            }
        }
        
        if (removed.length > 0) {
            this.heap = remaining;
            this._rebuildIndexMap();
            this._heapify();
        }
        
        return removed;
    }

    /**
     * Clear the queue
     */
    clear() {
        this.heap = [];
        this.indexMap.clear();
    }

    /**
     * Get all items as array (for debugging)
     * @returns {Array<{item: *, priority: number}>}
     */
    toArray() {
        return this.heap.map(node => ({
            item: node.item,
            priority: node.priority
        }));
    }

    /**
     * Get queue size
     * @returns {number}
     */
    get size() {
        return this.heap.length;
    }

    /**
     * Check if queue is empty
     * @returns {boolean}
     */
    get isEmpty() {
        return this.heap.length === 0;
    }

    // --- Private methods ---

    _bubbleUp(index) {
        while (index > 0) {
            const parentIndex = Math.floor((index - 1) / 2);
            
            if (this.heap[index].priority >= this.heap[parentIndex].priority) {
                break;
            }
            
            this._swap(index, parentIndex);
            index = parentIndex;
        }
    }

    _bubbleDown(index) {
        const length = this.heap.length;
        
        while (true) {
            const leftChild = 2 * index + 1;
            const rightChild = 2 * index + 2;
            let smallest = index;
            
            if (leftChild < length && 
                this.heap[leftChild].priority < this.heap[smallest].priority) {
                smallest = leftChild;
            }
            
            if (rightChild < length && 
                this.heap[rightChild].priority < this.heap[smallest].priority) {
                smallest = rightChild;
            }
            
            if (smallest === index) {
                break;
            }
            
            this._swap(index, smallest);
            index = smallest;
        }
    }

    _swap(i, j) {
        [this.heap[i], this.heap[j]] = [this.heap[j], this.heap[i]];
        this.indexMap.set(this.heap[i].id, i);
        this.indexMap.set(this.heap[j].id, j);
    }

    _heapify() {
        // Build heap from bottom up (Floyd's algorithm)
        for (let i = Math.floor(this.heap.length / 2) - 1; i >= 0; i--) {
            this._bubbleDown(i);
        }
    }

    _rebuildIndexMap() {
        this.indexMap.clear();
        for (let i = 0; i < this.heap.length; i++) {
            this.indexMap.set(this.heap[i].id, i);
        }
    }
}

export default PriorityQueue;