import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Chess } from 'chess.js';
import { v4 as uuidv4 } from 'uuid';
import { useLocation } from 'react-router-dom';
import { ArrowLeft, ArrowRight, RefreshCw } from 'lucide-react';
import ChessboardWrapper from '../components/ChessboardWrapper';
import RepertoireHeader from '../components/RepertoireHeader';
import AnalysisPanel from '../components/AnalysisPanel';
import { loadRepertoire, saveRepertoire } from '../utils/storage';

const resolvePath = (root, ids) => {
    if (!root) return [];
    const nodes = [root];
    let current = root;
    for (const id of ids) {
        if (id === root.id) continue;
        const child = current.children?.find(c => c.id === id);
        if (!child) break;
        nodes.push(child);
        current = child;
    }
    return nodes;
};

const updateNodeInTree = (node, targetId, updater) => {
    if (node.id === targetId) return updater(node);
    if (!node.children?.length) return node;
    let changed = false;
    const nextChildren = node.children.map(child => {
        const updated = updateNodeInTree(child, targetId, updater);
        if (updated !== child) changed = true;
        return updated;
    });
    return changed ? { ...node, children: nextChildren } : node;
};

const collectSubtreeIds = (node, acc = new Set()) => {
    acc.add(node.id);
    if (node.children) {
        node.children.forEach(c => collectSubtreeIds(c, acc));
    }
    return acc;
};

const removeNodeFromTree = (node, targetId) => {
    if (!node.children?.length) return { nextNode: node, deletedNode: null };
    const directIdx = node.children.findIndex(c => c.id === targetId);
    if (directIdx !== -1) {
        const deletedNode = node.children[directIdx];
        const nextChildren = node.children.filter(c => c.id !== targetId);
        return { nextNode: { ...node, children: nextChildren }, deletedNode };
    }
    let deletedNode = null;
    const nextChildren = node.children.map(child => {
        if (deletedNode) return child;
        const res = removeNodeFromTree(child, targetId);
        if (res.deletedNode) {
            deletedNode = res.deletedNode;
            return res.nextNode;
        }
        return child;
    });
    return deletedNode ? { nextNode: { ...node, children: nextChildren }, deletedNode } : { nextNode: node, deletedNode: null };
};

export default function Editor() {
    const [repertoire, setRepertoire] = useState(() => loadRepertoire());
    const [side, setSide] = useState('white');
    const [boardOrientation, setBoardOrientation] = useState('white');
    const location = useLocation();

    // Core Tree State (path of IDs from root)
    const [pathIds, setPathIds] = useState(() => [repertoire['white']?.id || 'root']);
    const [activeTreeId, setActiveTreeId] = useState(null);
    const [futureIds, setFutureIds] = useState([]);

    const resolvedPath = useMemo(
        () => resolvePath(repertoire[side], pathIds),
        [repertoire, side, pathIds]
    );
    const history = resolvedPath.slice(0, -1);
    const currentNode = resolvedPath[resolvedPath.length - 1] || repertoire[side];

    // Derived Visual State: FEN string
    const currentFen = currentNode?.fen || new Chess().fen();

    const loadTree = useCallback((treeId) => {
        const savedRep = loadRepertoire();
        const snapshot = savedRep.savedVariations?.find(t => t.id === treeId);

        if (snapshot) {
            const root = savedRep[snapshot.rootColor];
            const validNodes = resolvePath(root, snapshot.pathIds);

            setSide(snapshot.rootColor);
            setBoardOrientation(snapshot.rootColor);
            setPathIds(validNodes.map(n => n.id));
            setFutureIds([]);
            setActiveTreeId(snapshot.id);
            setRepertoire(savedRep);
        }
    }, []);

    // Load initial tree if provided
    useEffect(() => {
        const treeId = location.state?.loadTreeId;
        if (!treeId) return;
        let cancelled = false;
        Promise.resolve().then(() => {
            if (!cancelled) loadTree(treeId);
        });
        return () => {
            cancelled = true;
        };
    }, [location.state, loadTree]);

    // Persist
    useEffect(() => {
        saveRepertoire(repertoire);
    }, [repertoire]);

    const appendToActiveTree = (savedVariations, targetTreeId, parentId, nodeId) => {
        if (!targetTreeId || !savedVariations) return savedVariations;
        const treeIndex = savedVariations.findIndex(t => t.id === targetTreeId);
        if (treeIndex === -1) return savedVariations;

        const tree = savedVariations[treeIndex];
        const lastId = tree.pathIds[tree.pathIds.length - 1];
        if (lastId !== parentId || tree.pathIds.includes(nodeId)) {
            return savedVariations;
        }

        const nextVariations = [...savedVariations];
        nextVariations[treeIndex] = {
            ...tree,
            pathIds: [...tree.pathIds, nodeId],
            date: new Date().toISOString()
        };
        return nextVariations;
    };

    const makeMove = useCallback((moveInput) => {
        try {
            const game = new Chess(currentFen);
            let move = null;
            try {
                move = game.move(moveInput);
            } catch {
                return false;
            }

            if (move) {
                const newFen = game.fen();
                const existingChild = currentNode.children.find(c => c.san === move.san);

                if (existingChild) {
                    setPathIds(prev => [...prev, existingChild.id]);
                    setFutureIds([]);
                    if (activeTreeId) {
                        setRepertoire(prev => ({
                            ...prev,
                            savedVariations: appendToActiveTree(prev.savedVariations, activeTreeId, currentNode.id, existingChild.id)
                        }));
                    }
                } else {
                    const newChild = {
                        id: uuidv4(),
                        san: move.san,
                        fen: newFen,
                        children: [],
                        comments: '',
                        learning: { box: 0, nextReview: Date.now() }
                    };
                    setRepertoire(prev => {
                        const nextRoot = updateNodeInTree(prev[side], currentNode.id, node => ({
                            ...node,
                            children: [...node.children, newChild]
                        }));
                        return {
                            ...prev,
                            [side]: nextRoot,
                            savedVariations: appendToActiveTree(prev.savedVariations, activeTreeId, currentNode.id, newChild.id)
                        };
                    });
                    setPathIds(prev => [...prev, newChild.id]);
                    setFutureIds([]);
                }
                return true;
            }
        } catch {
            return false;
        }
        return false;
    }, [currentFen, currentNode, side, activeTreeId]);

    // Helper to format PGN
    const formatPGN = (historyMoves) => {
        return historyMoves.reduce((acc, move, i) => {
            const moveNum = Math.floor(i / 2) + 1;
            if (i % 2 === 0) {
                return acc + (i > 0 ? ' ' : '') + moveNum + '. ' + move;
            } else {
                return acc + ' ' + move;
            }
        }, '');
    };

    // Helper to find path to a node
    const findPathToNode = (root, targetId) => {
        if (root.id === targetId) return [root];
        for (const child of root.children) {
            const path = findPathToNode(child, targetId);
            if (path) return [root, ...path];
        }
        return null;
    };

    const handleLoadLine = (leafId) => {
        const root = repertoire[side];
        const path = findPathToNode(root, leafId);
        if (path) {
            setPathIds(path.map(n => n.id));
            setFutureIds([]);
        }
    };

    const handleDeleteNode = (targetId) => {
        const root = repertoire[side];
        const { nextNode, deletedNode } = removeNodeFromTree(root, targetId);
        if (!deletedNode) return;

        const deletedIds = collectSubtreeIds(deletedNode);
        const updatedVariations = (repertoire.savedVariations || []).reduce((acc, tree) => {
            const cutIndex = tree.pathIds.findIndex(id => deletedIds.has(id));
            if (cutIndex === -1) {
                acc.push(tree);
            } else {
                const truncatedPath = tree.pathIds.slice(0, cutIndex);
                if (truncatedPath.length > 1) {
                    acc.push({
                        ...tree,
                        pathIds: truncatedPath,
                        date: new Date().toISOString()
                    });
                }
            }
            return acc;
        }, []);

        setRepertoire(prev => ({
            ...prev,
            [side]: nextNode,
            savedVariations: updatedVariations
        }));

        const deletedIdx = pathIds.findIndex(id => deletedIds.has(id));
        if (deletedIdx !== -1) {
            setPathIds(pathIds.slice(0, Math.max(1, deletedIdx)));
            setFutureIds([]);
        }
    };

    const handleDeleteLine = (leafId) => {
        const root = repertoire[side];
        const path = findPathToNode(root, leafId);
        if (!path || path.length < 2) return;

        let deleteTarget = path[path.length - 1]; // Default to leaf

        // Walk upwards to find the highest exclusive parent
        for (let i = path.length - 2; i >= 0; i--) {
            const parent = path[i];
            const child = path[i + 1];

            if (parent.children.length > 1) {
                // Branch point found, delete the child that leads to our line
                deleteTarget = child;
                break;
            } else if (parent === root) {
                // Reached root, delete the child of root
                deleteTarget = child;
                break;
            } else {
                // Parent has only 1 child and is not root, so it is part of the line
                deleteTarget = parent;
            }
        }

        handleDeleteNode(deleteTarget.id);
    };

    function onPieceDrop(source, target) {
        return makeMove({ from: source, to: target, promotion: 'q' });
    }

    const handleBack = () => {
        if (pathIds.length <= 1) return;
        const currentId = pathIds[pathIds.length - 1];
        setPathIds(prev => prev.slice(0, -1));
        setFutureIds(prev => [currentId, ...prev]);
    };

    const handleForward = () => {
        if (futureIds.length === 0) return;
        const nextId = futureIds[0];
        setFutureIds(prev => prev.slice(1));
        setPathIds(prev => [...prev, nextId]);
    };

    // Breadcrumbs Calculation
    const getBreadcrumbs = () => {
        return [side === 'white' ? 'White Repertoire' : 'Black Repertoire'];
    };

    const handleSettingsClick = () => {
        const newSide = side === 'white' ? 'black' : 'white';
        setSide(newSide);
        setBoardOrientation(newSide);
        setPathIds([repertoire[newSide]?.id || 'root']);
        setFutureIds([]);
        setActiveTreeId(null);
    };

    const handleSaveAnnotation = (text) => {
        setRepertoire(prev => ({
            ...prev,
            [side]: updateNodeInTree(prev[side], currentNode.id, node => ({
                ...node,
                comments: text
            }))
        }));
    };

    const handleGapClick = () => {
        const queue = [currentNode];
        while (queue.length > 0) {
            const node = queue.shift();
            if (node.children.length === 0 && node !== currentNode) {
                alert("Gap navigation: Jump to " + node.san);
                return;
            }
            queue.push(...node.children);
        }
        alert("No gaps found in this line!");
    };

    const handleMoveSelect = (san) => {
        makeMove(san);
    };

    // Generate lines for "My Lines" tab
    const getRepertoireLines = () => {
        const lines = [];
        const traverse = (node, pathSan) => {
            if (node.children.length === 0 && pathSan.length > 0) {
                lines.push({
                    id: node.id,
                    name: formatPGN(pathSan),
                    line: pathSan.join(' '),
                    date: new Date().toISOString(),
                    rootColor: side
                });
            }
            for (const child of node.children) {
                traverse(child, [...pathSan, child.san]);
            }
        };
        traverse(repertoire[side], []);
        return lines;
    };

    return (
        <div className="bg-primary" style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
            <RepertoireHeader
                breadcrumbs={getBreadcrumbs()}
                onSettingsClick={handleSettingsClick}
            />

            <div style={{
                flex: '0 0 auto',
                width: '100%',
                maxWidth: '420px',
                height: 'auto',
                maxHeight: '55vh', // Limit board height on mobile
                margin: '0 auto',
                padding: '0.5rem',
                display: 'flex',
                flexDirection: 'column'
            }}>
                <ChessboardWrapper
                    position={currentFen}
                    onPieceDrop={onPieceDrop}
                    orientation={boardOrientation}
                />

                {/* Controls */}
                <div style={{ display: 'flex', justifyContent: 'center', gap: '1rem', marginTop: '0.5rem' }}>
                    <button className="btn btn-secondary" onClick={handleBack} disabled={history.length === 0} title="Back">
                        <ArrowLeft size={20} />
                    </button>
                    <button className="btn btn-secondary" onClick={() => setBoardOrientation(o => o === 'white' ? 'black' : 'white')} title="Flip Board">
                        <RefreshCw size={20} />
                    </button>
                    <button className="btn btn-secondary" onClick={handleForward} disabled={futureIds.length === 0} title="Forward">
                        <ArrowRight size={20} />
                    </button>
                </div>
            </div>

            <AnalysisPanel
                fen={currentFen}
                currentNode={currentNode}
                activeVariationName={null}
                currentLine={(() => {
                    const moves = [...history.slice(1), currentNode].filter(n => n?.san);
                    return moves.reduce((acc, move, i) => {
                        const moveNum = Math.floor(i / 2) + 1;
                        if (i % 2 === 0) {
                            return acc + (i > 0 ? ' ' : '') + moveNum + '. ' + move.san;
                        } else {
                            return acc + ' ' + move.san;
                        }
                    }, '');
                })()}
                onMoveClick={(child) => {
                    setPathIds(prev => [...prev, child.id]);
                    setFutureIds([]);
                }}
                onMoveSelect={handleMoveSelect}
                onGapClick={handleGapClick}
                onSaveAnnotation={handleSaveAnnotation}
                savedVariations={getRepertoireLines()}
                onLoadTree={handleLoadLine}
                onDeleteMove={handleDeleteNode}
                onDeleteLine={handleDeleteLine}
            />
        </div>
    );
}
